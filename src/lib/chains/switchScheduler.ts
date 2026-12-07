// Hourly switch detection over Rybbit (src/lib/chains/switches.ts for the rule). Runs whenever Rybbit
// is connected: the /chains counters ("switches in 30 days") need it with or without Telegram. The
// first run looks 30 days back so those counters mean something on day one; later runs re-read the
// last two days, and the unique key on ChainSwitch makes the overlap a no-op.
//
// Per event: a new drop or switch is stored; a stored drop that another host picked up within the
// pair window becomes a switch; a host without a chain that picked up a member's traffic joins that
// chain when the chain has autoAdd on. Messages go out only with the chainSwitch alert switched on.

import { prisma } from "@/lib/prisma";
import { readRybbitConfig } from "@/lib/rybbit/config";
import { createRybbitClient } from "@/lib/rybbit/client";
import { HOUR_MS, hourLabel, lastFullHour } from "@/lib/rybbit/hours";
import { notifyUser } from "@/lib/notify";
import { NOTIFY_L, normalizeLang } from "@/lib/notifyI18n";
import { getAlertSettings } from "@/lib/alertScheduler";
import { isMissingTable } from "@/lib/gsc/performance";
import { listGroups, groupOfHost, addMember } from "./groups";
import { discoverHosts, hourlyByHost } from "./rybbitHosts";
import { detectSwitches, DEFAULT_SWITCH_OPTIONS, type DetectedEvent } from "./switches";

const TICK_MS = 60 * 60 * 1000;
const FIRST_RUN_HOURS = 30 * 24;
const RERUN_HOURS = 48;
const STATE_KEY = (userId: string) => `chains_detect_h0:${userId}`;

/** Users to watch: the instance owner (a fresh network has no chains yet, its switches are how it
 *  finds them) and every workspace that has chains. */
async function watchedUsers(): Promise<string[]> {
  const owners = await prisma.user.findMany({ where: { isOwner: true }, select: { id: true } });
  let withGroups: { userId: string }[] = [];
  try { withGroups = await prisma.chainGroup.findMany({ select: { userId: true }, distinct: ["userId"] }); }
  catch (e) { if (!isMissingTable(e)) throw e; return []; }
  return [...new Set([...owners.map(o => o.id), ...withGroups.map(g => g.userId)])];
}

const stamp = (h: number) => `${hourLabel(h).slice(8, 10)}.${hourLabel(h).slice(5, 7)} ${hourLabel(h).slice(11, 16)} UTC`;

export async function runChainSwitchesOnce(now = new Date(), onlyUser?: string): Promise<number> {
  const cfg = await readRybbitConfig();
  if (!cfg) return 0;
  const client = createRybbitClient(cfg);
  const users = onlyUser ? [onlyUser] : await watchedUsers();
  if (!users.length) return 0;
  const { hosts } = await discoverHosts(cfg, client, now);
  if (!hosts.length) return 0;

  const h0 = lastFullHour(now);
  const o = DEFAULT_SWITCH_OPTIONS;
  let stored = 0;
  for (const userId of users) {
    const groups = await listGroups(userId);
    if (groups === null) return 0;
    const state = await prisma.instanceSetting.findUnique({ where: { key: STATE_KEY(userId) } });
    const last = state ? Number(state.value) : NaN;
    const fromHour = Number.isFinite(last) ? Math.max(h0 - FIRST_RUN_HOURS, Math.min(last - 6, h0 - RERUN_HOURS)) : h0 - FIRST_RUN_HOURS;
    const fetchFrom = fromHour - o.pairWindowHours - o.k - o.prevHours - 2;

    const { series, failed } = await hourlyByHost(cfg, client, hosts, fetchFrom, h0, "all");
    for (const f of failed) console.warn(`[chain-switch] host ${f.host}: ${f.code}`);
    // A failed host would read as a drop to zero: only judge on hosts that answered, and only when
    // most did.
    if (failed.length > hosts.length / 2) continue;
    const users2 = new Map([...series].map(([h, m]) => [h, new Map([...m].map(([hr, p]) => [hr, p.users]))]));
    const events = detectSwitches(users2, h0, fromHour, groupOfHost(groups));

    const settings = await getAlertSettings(userId);
    const L = NOTIFY_L[normalizeLang(settings.lang)];
    const nameOf = new Map(groups.map(g => [g.id, g.name]));
    const autoAddOf = new Map(groups.map(g => [g.id, g.autoAdd]));
    // Oldest first, so a chain that grows by auto-add sees its new member before the next event.
    for (const e of [...events].reverse()) {
      const saved = await saveEvent(userId, e, autoAddOf);
      if (!saved) continue;
      stored++;
      // Events older than a day are history (the first run's backfill), not news.
      if (!settings.chainSwitch.on || h0 - Math.max(e.hour, e.riseHour ?? e.hour) > 24) continue;
      const chain = e.groupId ? nameOf.get(e.groupId) ?? null : null;
      const title = e.kind === "switch" ? L.chainSwitchTitle(e.fromHost, e.toHost!) : L.chainDropTitle(e.fromHost);
      const message = e.kind === "switch"
        ? L.chainSwitchMsg(e.fromHost, e.toHost!, e.fromBaseline, e.fromLast, e.toLast ?? 0, stamp(Math.max(e.hour, e.riseHour ?? e.hour)), chain, saved.joined)
        : L.chainDropMsg(e.fromHost, e.fromBaseline, e.fromLast, stamp(e.hour), chain);
      const dedupeKey = `chain_${e.kind}:${e.fromHost}:${e.hour}`;
      try {
        await prisma.alertEvent.create({ data: { userId, type: `chain_${e.kind}`, siteId: null, title, message, dedupeKey } });
      } catch { continue; }
      const ok = await notifyUser(userId, `${title}\n\n${message}`);
      if (ok) await prisma.alertEvent.updateMany({ where: { userId, dedupeKey }, data: { sent: true } });
    }
    await prisma.instanceSetting.upsert({ where: { key: STATE_KEY(userId) }, create: { key: STATE_KEY(userId), value: String(h0) }, update: { value: String(h0) } });
  }
  return stored;
}

/** Stores one event. Returns null when nothing changed (already stored as is). */
async function saveEvent(userId: string, e: DetectedEvent, autoAddOf: Map<string, boolean>): Promise<{ joined: boolean } | null> {
  const hour = new Date(e.hour * HOUR_MS);
  const existing = await prisma.chainSwitch.findUnique({ where: { userId_fromHost_hour: { userId, fromHost: e.fromHost, hour } } });
  if (existing && (existing.kind === "switch" || e.kind === "drop")) return null;

  let joined = false;
  if (e.kind === "switch" && e.joinsGroup && e.toHost && autoAddOf.get(e.joinsGroup)) {
    try { await addMember(userId, e.joinsGroup, e.toHost, "auto"); joined = true; } catch { /* taken meanwhile */ }
  }
  const data = {
    groupId: e.groupId, kind: e.kind, toHost: e.toHost,
    riseHour: e.riseHour != null ? new Date(e.riseHour * HOUR_MS) : null,
    fromBaseline: e.fromBaseline, fromLast: e.fromLast, toLast: e.toLast, autoAdded: joined,
  };
  if (existing) await prisma.chainSwitch.update({ where: { id: existing.id }, data });
  else {
    try { await prisma.chainSwitch.create({ data: { userId, fromHost: e.fromHost, hour, ...data } }); }
    catch { return null; } // a concurrent run stored it
  }
  return { joined };
}

let started = false;
let running = false;

export function startChainSwitchScheduler() {
  if (started) return;
  started = true;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const n = await runChainSwitchesOnce();
      if (n) console.log(`[chain-switch] stored ${n} event(s)`);
    } catch (e) {
      console.warn("[chain-switch] tick failed:", e);
    } finally {
      running = false;
    }
  };
  // A few minutes past start, then hourly: Rybbit's last hour is complete by then.
  setTimeout(tick, 3 * 60_000);
  setInterval(tick, TICK_MS);
}
