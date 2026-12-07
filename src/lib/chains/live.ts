// The hourly view of /chains: every chain and host from Rybbit over the last 24 h / 48 h / 7 days,
// stacked by chain or by host, plus the detector's events. The route and the MCP tool both return
// exactly this.

import { prisma } from "@/lib/prisma";
import { readRybbitConfig } from "@/lib/rybbit/config";
import { createRybbitClient, RYBBIT_SOURCES, type RybbitMetric, type RybbitPoint, type RybbitSource } from "@/lib/rybbit/client";
import { RybbitError, type RybbitErrorCode } from "@/lib/rybbit/transport";
import { HOUR_MS, lastFullHour } from "@/lib/rybbit/hours";
import { siteHost, bareHost } from "@/lib/siteMoves/chain";
import { isMissingTable } from "@/lib/gsc/performance";
import { listGroups, groupOfHost, type ChainGroupRow } from "./groups";
import { discoverHosts, hourlyByHost } from "./rybbitHosts";
import { buildStackedSeries, REST_KEY } from "./series";
import { chainColor, REST_COLOR } from "./palette";

export type LivePeriod = "24h" | "48h" | "7d";
export const LIVE_PERIODS: readonly LivePeriod[] = ["24h", "48h", "7d"];
const PERIOD_HOURS: Record<LivePeriod, number> = { "24h": 24, "48h": 48, "7d": 168 };
export const UNCHAINED_KEY = "__unchained";

export interface LiveQuery {
  period?: unknown; source?: unknown; metric?: unknown; chart?: unknown; scope?: unknown; limit?: unknown;
}

export const normalizeLivePeriod = (v: unknown): LivePeriod => ((LIVE_PERIODS as readonly string[]).includes(String(v)) ? (v as LivePeriod) : "24h");
export const normalizeSource = (v: unknown): RybbitSource => ((RYBBIT_SOURCES as readonly string[]).includes(String(v)) ? (v as RybbitSource) : "all");
export const normalizeLiveMetric = (v: unknown): RybbitMetric => (v === "sessions" || v === "pageviews" ? v : "users");
const normalizeLimit = (v: unknown): number | "all" => {
  if (v === "all") return "all";
  const n = typeof v === "number" ? v : /^\d+$/.test(String(v ?? "")) ? parseInt(String(v), 10) : NaN;
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : 12;
};

export interface LiveTotals { users: number; sessions: number; pageviews: number }
export interface LiveHost {
  host: string;
  groupId: string | null;
  /** OpenGSC sites on this host, for links; empty for a domain that only exists in Rybbit. */
  siteIds: string[];
  totals: LiveTotals;
  color: string;
  /** null when the host's series could not be read. */
  error: RybbitErrorCode | null;
}
export interface LiveEvent {
  id: string; kind: "switch" | "drop"; groupId: string | null;
  fromHost: string; toHost: string | null; hour: string; riseHour: string | null;
  fromBaseline: number; fromLast: number; toLast: number | null; autoAdded: boolean;
}
export interface LiveView {
  configured: true;
  status: "ok" | "partial" | "failed";
  error: RybbitErrorCode | null;
  period: LivePeriod; source: RybbitSource; metric: RybbitMetric; chart: "chains" | "sites";
  scope: string; scopeError?: "not_found";
  hours: { from: string; to: string; count: number };
  groups: (ChainGroupRow & { totals: LiveTotals; color: string; inRybbit: number; switches30d: number })[];
  hosts: LiveHost[];
  /** Members of the chains in scope that Rybbit has not seen in the last 10 days. */
  missing: { host: string; groupId: string }[];
  series: Array<Record<string, number | string>>;
  keys: { key: string; label: string; color: string }[];
  restCount: number;
  totals: LiveTotals;
  events: { switches24h: number; drops24h: number; switches30d: number; recent: LiveEvent[] };
  notifyOn: boolean;
}
export type LiveAnswer = LiveView | { configured: false } | { needsDbPush: true };

// The palette starts with slate, which is also the colour of "no chain" and "other" here: series
// start one step later so a chain never looks like the leftovers.
const seriesColor = (i: number) => chainColor(i + 1);

const zero = (): LiveTotals => ({ users: 0, sessions: 0, pageviews: 0 });
const add = (t: LiveTotals, p: RybbitPoint | undefined) => { if (p) { t.users += p.users; t.sessions += p.sessions; t.pageviews += p.pageviews; } };
const iso = (h: number) => new Date(h * HOUR_MS).toISOString().replace(".000Z", "Z");

export async function chainEvents(userId: string, scope: string, now = new Date()) {
  const where: { userId: string; groupId?: string | null } = { userId };
  if (scope === "unchained") where.groupId = null;
  else if (scope !== "all") where.groupId = scope;
  const d24 = new Date(now.getTime() - 24 * HOUR_MS), d30 = new Date(now.getTime() - 30 * 24 * HOUR_MS);
  const [switches24h, drops24h, switches30d, rows] = await Promise.all([
    prisma.chainSwitch.count({ where: { ...where, kind: "switch", hour: { gte: d24 } } }),
    prisma.chainSwitch.count({ where: { ...where, kind: "drop", hour: { gte: d24 } } }),
    prisma.chainSwitch.count({ where: { ...where, kind: "switch", hour: { gte: d30 } } }),
    prisma.chainSwitch.findMany({ where: { ...where, hour: { gte: d30 } }, orderBy: [{ hour: "desc" }, { fromHost: "asc" }], take: 30 }),
  ]);
  const recent: LiveEvent[] = rows.map(r => ({
    id: r.id, kind: r.kind === "switch" ? "switch" : "drop", groupId: r.groupId,
    fromHost: r.fromHost, toHost: r.toHost, hour: r.hour.toISOString(), riseHour: r.riseHour?.toISOString() ?? null,
    fromBaseline: r.fromBaseline, fromLast: r.fromLast, toLast: r.toLast, autoAdded: r.autoAdded,
  }));
  return { switches24h, drops24h, switches30d, recent };
}

async function switchesByGroup(userId: string, now: Date): Promise<Map<string, number>> {
  const rows = await prisma.chainSwitch.groupBy({
    by: ["groupId"], where: { userId, kind: "switch", hour: { gte: new Date(now.getTime() - 30 * 24 * HOUR_MS) } }, _count: { _all: true },
  });
  return new Map(rows.filter(r => r.groupId).map(r => [r.groupId as string, r._count._all]));
}

async function notifyOn(userId: string): Promise<boolean> {
  const { getAlertSettings } = await import("@/lib/alertScheduler");
  return (await getAlertSettings(userId)).chainSwitch.on;
}

export async function liveChains(userId: string, q: LiveQuery, now = new Date()): Promise<LiveAnswer> {
  const cfg = await readRybbitConfig();
  if (!cfg) return { configured: false };
  const groups = await listGroups(userId);
  if (groups === null) return { needsDbPush: true };

  const period = normalizeLivePeriod(q.period);
  const source = normalizeSource(q.source);
  const metric = normalizeLiveMetric(q.metric);
  const limit = normalizeLimit(q.limit);
  let scope = String(q.scope || "all");
  let scopeError: "not_found" | undefined;
  if (scope !== "all" && scope !== "unchained" && !groups.some(g => g.id === scope)) { scopeError = "not_found"; scope = "all"; }
  const chart: "chains" | "sites" = scope === "all" && q.chart !== "sites" ? "chains" : "sites";

  const h0 = lastFullHour(now);
  const n = PERIOD_HOURS[period];
  const fromHour = h0 - n + 1;
  const hourList = Array.from({ length: n }, (_, i) => fromHour + i);
  const groupOf = groupOfHost(groups);

  let events: LiveView["events"] = { switches24h: 0, drops24h: 0, switches30d: 0, recent: [] };
  let perGroupSwitches = new Map<string, number>();
  try {
    [events, perGroupSwitches] = await Promise.all([chainEvents(userId, scope, now), switchesByGroup(userId, now)]);
  } catch (e) {
    if (!isMissingTable(e)) throw e;
    return { needsDbPush: true };
  }

  const base = {
    configured: true as const, period, source, metric, chart, scope, ...(scopeError ? { scopeError } : {}),
    hours: { from: iso(fromHour), to: iso(h0), count: n },
    notifyOn: await notifyOn(userId), events,
  };

  const client = createRybbitClient(cfg);
  let discovered;
  try {
    discovered = await discoverHosts(cfg, client, now);
  } catch (e) {
    const code = e instanceof RybbitError ? e.code : "unreachable";
    return {
      ...base, status: "failed", error: code,
      groups: groups.map((g, i) => ({ ...g, totals: zero(), color: seriesColor(i), inRybbit: 0, switches30d: perGroupSwitches.get(g.id) ?? 0 })),
      hosts: [], missing: [], series: [], keys: [], restCount: 0, totals: zero(),
    };
  }

  const inScope = discovered.hosts.filter(h => {
    const g = groupOf.get(h.host) ?? null;
    return scope === "all" ? true : scope === "unchained" ? g === null : g === scope;
  });
  const { series, failed } = await hourlyByHost(cfg, client, inScope, fromHour, h0, source);
  const failedBy = new Map(failed.map(f => [f.host, f.code]));

  const sites = await prisma.site.findMany({ where: { userId }, select: { id: true, url: true } });
  const sitesOf = new Map<string, string[]>();
  for (const s of sites) {
    const h = siteHost(s.url);
    if (h) sitesOf.set(bareHost(h), [...(sitesOf.get(bareHost(h)) ?? []), s.id]);
  }

  const totalsOf = new Map<string, LiveTotals>();
  for (const h of inScope) {
    const t = zero();
    for (const hr of hourList) add(t, series.get(h.host)?.get(hr));
    totalsOf.set(h.host, t);
  }
  const value = (host: string, hr: number) => series.get(host)?.get(hr)?.[metric] ?? 0;

  // Chart columns.
  let keys: LiveView["keys"] = [];
  let rows: Array<Record<string, number | string>> = [];
  let restCount = 0;
  const hostColor = new Map<string, string>();
  const days = hourList.map(String);
  if (chart === "chains") {
    const perKey = new Map<string, Map<string, number>>();
    const keyOf = (host: string) => groupOf.get(host) ?? UNCHAINED_KEY;
    for (const h of inScope) {
      const k = keyOf(h.host);
      const m = perKey.get(k) ?? new Map<string, number>();
      for (const hr of hourList) m.set(String(hr), (m.get(String(hr)) ?? 0) + value(h.host, hr));
      perKey.set(k, m);
    }
    const order = [...groups.map(g => g.id), UNCHAINED_KEY].filter(k => perKey.has(k));
    rows = buildStackedSeries(days, perKey, order, "all").series;
    keys = order.map(k => {
      const gi = groups.findIndex(g => g.id === k);
      return { key: k, label: gi >= 0 ? groups[gi].name : UNCHAINED_KEY, color: gi >= 0 ? seriesColor(gi) : REST_COLOR };
    });
    for (const h of inScope) {
      const gi = groups.findIndex(g => g.id === groupOf.get(h.host));
      hostColor.set(h.host, gi >= 0 ? seriesColor(gi) : REST_COLOR);
    }
  } else {
    const per = new Map(inScope.map(h => [h.host, new Map(hourList.map(hr => [String(hr), value(h.host, hr)]))]));
    const order = inScope.map(h => h.host).sort((a, b) => (totalsOf.get(b)![metric] - totalsOf.get(a)![metric]) || a.localeCompare(b));
    const st = buildStackedSeries(days, per, order.filter(h => totalsOf.get(h)![metric] > 0), limit);
    rows = st.series;
    restCount = st.restCount;
    st.shown.forEach((h, i) => hostColor.set(h, seriesColor(i)));
    keys = st.shown.map(h => ({ key: h, label: h, color: hostColor.get(h)! }));
    if (st.restCount) keys.push({ key: REST_KEY, label: REST_KEY, color: REST_COLOR });
  }
  const seriesOut = rows.map(r => ({ ...r, date: iso(Number(r.date)) }));

  const hosts: LiveHost[] = inScope.map(h => ({
    host: h.host, groupId: groupOf.get(h.host) ?? null, siteIds: sitesOf.get(h.host) ?? [],
    totals: totalsOf.get(h.host)!, color: hostColor.get(h.host) ?? REST_COLOR, error: failedBy.get(h.host) ?? null,
  })).sort((a, b) => (b.totals[metric] - a.totals[metric]) || a.host.localeCompare(b.host));

  const seen = new Set(discovered.hosts.map(h => h.host));
  const missing = groups
    .filter(g => scope === "all" || g.id === scope)
    .flatMap(g => g.members.filter(m => !seen.has(m.host)).map(m => ({ host: m.host, groupId: g.id })));

  const totals = zero();
  for (const h of hosts) { totals.users += h.totals.users; totals.sessions += h.totals.sessions; totals.pageviews += h.totals.pageviews; }

  const groupsOut = groups.map((g, i) => {
    const t = zero();
    let inRybbit = 0;
    for (const m of g.members) {
      if (seen.has(m.host)) inRybbit++;
      const ht = totalsOf.get(m.host);
      if (ht) { t.users += ht.users; t.sessions += ht.sessions; t.pageviews += ht.pageviews; }
    }
    return { ...g, totals: t, color: seriesColor(i), inRybbit, switches30d: perGroupSwitches.get(g.id) ?? 0 };
  });

  const status: LiveView["status"] = !inScope.length || failed.length < inScope.length ? (failed.length ? "partial" : "ok") : "failed";
  return {
    ...base, status, error: status === "failed" ? failed[0]?.code ?? null : null,
    groups: groupsOut, hosts, missing, series: seriesOut, keys, restCount, totals,
  };
}
