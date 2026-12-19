// Bing / Yandex portfolio snapshots (EnginePortfolioCache) — the one rebuild behind both
// /api/gsc/portfolio-engine?refresh=1 (the dashboard's Sync button) and the daily refresh that
// runs right after the scheduled Google sync (syncScheduler.ts), so the dashboard reads the same
// snapshot whichever of the two built it.
//
// Unlike the Google portfolio (which lists the sites in our DB), this enumerates the engine's
// OWN verified sites — across every connected account — because a user may have sites in
// Bing/Yandex that were never added to Google. Each site is returned in the SAME per-site shape
// as /api/gsc/portfolio so the dashboard renders it through the identical UI. Where an engine
// site matches a DB site by domain, we reuse that DB id so tags/favorites carry over; otherwise
// it gets a synthetic id.
//
// Cost: Bing = 1 GetUserSites/key + 1 traffic call/site. Yandex = 1 user + 1 hosts/token + 1
// history/site. Concurrency-limited; the result is stored per user + engine + period.

import { prisma } from "@/lib/prisma";
import { getOwnerSettings, listEngineKeys } from "@/lib/engineKeysServer";
import { runUpsert } from "@/lib/db/upsert";
import { rawQuery } from "@/lib/db/raw";
import { periodToDays, resolveWindow } from "@/lib/periodWindow";
import { redactText } from "@/lib/providerLog/redact";

export type Engine = "bing" | "yandex";

const pct = (curr: number, prev: number) => (prev === 0 ? 0 : Math.round(((curr - prev) / prev) * 100));
const clean = (u: string) => u.replace(/^https?:\/\//, "").replace(/^sc-domain:/, "").replace(/\/.*$/, "");
const dstr = (d: Date) => d.toISOString().slice(0, 10);
const parseBingDate = (v: unknown): string => { const m = String(v ?? "").match(/\/Date\((\d+)/); return m ? new Date(parseInt(m[1], 10)).toISOString().slice(0, 10) : String(v).slice(0, 10); };
const sleep = (ms: number) => new Promise<void>(res => setTimeout(res, ms));

type Daily = { date: string; clicks: number; impressions: number; ctr: number; position: number }; // ctr as fraction

// ── The JSON the two engine APIs actually print (field names included), nothing more ──

/** Bing wraps every payload in `{ d: [...] }`. */
interface BingEnvelope<T> { d?: T[] }
/** One row of GetRankAndTrafficStats. Values are coerced below, never trusted. */
interface BingTrafficRow { Date?: unknown; Clicks?: unknown; Impressions?: unknown; AvgImpressionPosition?: unknown; AvgClickPosition?: unknown }
/** One row of GetQueryStats — only the fields the impression-weighted position reads. */
interface BingQueryRow { AvgImpressionPosition?: unknown; AvgClickPosition?: unknown; Impressions?: unknown }
/** One entry of GetUserSites — the field's case varied across Bing builds. */
interface BingSiteRow { Url?: unknown; url?: string }

interface YandexUser { user_id?: string | number }
interface YandexHost { host_id?: string; ascii_host_url?: unknown; unicode_host_url?: unknown }
interface YandexHostsBody { hosts?: YandexHost[] }
interface YandexHistoryPoint { date?: unknown; value?: number | null }
interface YandexHistoryIndicators { TOTAL_SHOWS?: YandexHistoryPoint[]; TOTAL_CLICKS?: YandexHistoryPoint[]; AVG_SHOW_POSITION?: YandexHistoryPoint[] }
interface YandexHistoryBody { indicators?: YandexHistoryIndicators }

/** Site identity as the dashboard card needs it: a DB site (tags carry over) or the engine-only synthetic id. */
interface EngineSiteBase { id: string; url: string; tags: string | null }
interface EngineSiteMetric { value: number; change: number }
interface EngineSiteSummary { clicks: EngineSiteMetric; impressions: EngineSiteMetric; ctr: EngineSiteMetric; position: EngineSiteMetric }
interface EngineSiteDatum {
  date: string; clicks: number; impressions: number; ctr: number; position: number;
  clicksC: number; impressionsC: number; ctrC: number; positionC: number;
  cN: number; iN: number; tN: number; pN: number; cCN: number; iCN: number; tCN: number; pCN: number;
}
/** One site card in the SAME per-site shape as /api/gsc/portfolio — the dashboard renders both identically. */
export interface EngineSite extends EngineSiteBase { data: EngineSiteDatum[]; summary: EngineSiteSummary | null; hasData: boolean }

// fetch with retries + a generous timeout — portfolio pulls hit each engine 100+ times, so a
// single transient timeout/429 must not silently drop a site's data.
async function fetchRetry(url: string, init: RequestInit = {}, tries = 3, timeoutMs = 20_000): Promise<Response | null> {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
      if (r.ok) return r;
      if (r.status !== 429 && r.status < 500) return r; // 4xx (bad key/site) — no point retrying
    } catch { /* network / timeout → retry */ }
    if (i < tries - 1) await new Promise(res => setTimeout(res, 500 * (i + 1)));
  }
  return null;
}

// Fetch + parse JSON, retrying when the response is 200 OK but the extracted payload is EMPTY.
// Bing/Yandex throttle heavy batch pulls by returning a valid-but-empty body (no error), which
// plain retry-on-error never catches — this is what silently blanked some sites.
async function fetchNonEmpty<T>(url: string, init: RequestInit, isEmpty: (j: T) => boolean, tries = 4): Promise<T | null> {
  for (let i = 0; i < tries; i++) {
    const r = await fetchRetry(url, init, 2);
    if (r && r.ok) {
      const j = await r.json().catch(() => null);
      if (j && !isEmpty(j)) return j;
    } else if (r && r.status < 500 && r.status !== 429) {
      return null; // 4xx (bad key/site) — genuinely nothing to get
    }
    if (i < tries - 1) await new Promise(res => setTimeout(res, 700 * (i + 1)));
  }
  return null;
}

async function pool<T, R>(items: T[], n: number, fn: (t: T) => Promise<R>): Promise<(R | undefined)[]> {
  const out: (R | undefined)[] = new Array(items.length);
  let i = 0;
  const worker = async () => { while (i < items.length) { const idx = i++; try { out[idx] = await fn(items[idx]); } catch { out[idx] = undefined; } } };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
  return out;
}

function buildPayload(site: EngineSiteBase, curr: Daily[], prev: Daily[], days: number): EngineSite {
  const norm = (arr: number[]) => { const lo = Math.min(...arr, 0), hi = Math.max(...arr, 1); return arr.map(v => (hi === lo ? 50 : Math.round(((v - lo) / (hi - lo)) * 85 + 5))); };
  const sum = (rows: Daily[]) => rows.reduce((a, m) => ({ clicks: a.clicks + m.clicks, impressions: a.impressions + m.impressions, ctr: a.ctr + m.ctr, position: a.position + m.position, n: a.n + 1 }), { clicks: 0, impressions: 0, ctr: 0, position: 0, n: 0 });
  const c = sum(curr), p = sum(prev);
  const avgCtr = (s: typeof c) => (s.n > 0 ? +((s.ctr / s.n) * 100).toFixed(2) : 0);
  const avgPos = (rows: Daily[]) => { const pts = rows.filter(r => r.position > 0); return pts.length ? +(pts.reduce((a, r) => a + r.position, 0) / pts.length).toFixed(1) : 0; };
  const summary = {
    clicks: { value: c.clicks, change: pct(c.clicks, p.clicks) },
    impressions: { value: c.impressions, change: pct(c.impressions, p.impressions) },
    ctr: { value: avgCtr(c), change: pct(avgCtr(c), avgCtr(p)) },
    position: { value: avgPos(curr), change: pct(avgPos(curr), avgPos(prev)) },
  };
  const prevByDate = new Map(prev.map(r => [r.date, r]));
  const clicks = curr.map(r => r.clicks), impressions = curr.map(r => r.impressions);
  const ctrs = curr.map(r => +((r.ctr * 100).toFixed(2))), positions = curr.map(r => +r.position.toFixed(1));
  const clicksC: number[] = [], impressionsC: number[] = [], ctrsC: number[] = [], positionsC: number[] = [];
  for (const r of curr) {
    const shifted = new Date(r.date); shifted.setDate(shifted.getDate() - days);
    const pr = prevByDate.get(dstr(shifted));
    clicksC.push(pr?.clicks ?? 0); impressionsC.push(pr?.impressions ?? 0);
    ctrsC.push(pr ? +((pr.ctr * 100).toFixed(2)) : 0); positionsC.push(pr ? +pr.position.toFixed(1) : 0);
  }
  // Position inverted: rank 1 at the top of the sparkline (see portfolio/route.ts).
  const flip = (arr: number[]) => norm(arr).map(v => 95 - v);
  const nC = norm(clicks), nI = norm(impressions), nT = norm(ctrs), nP = flip(positions);
  const nCC = norm(clicksC), nIC = norm(impressionsC), nTC = norm(ctrsC), nPC = flip(positionsC);
  const data = curr.map((r, i) => ({
    date: r.date, clicks: r.clicks, impressions: r.impressions, ctr: ctrs[i], position: positions[i],
    clicksC: clicksC[i], impressionsC: impressionsC[i], ctrC: ctrsC[i], positionC: positionsC[i],
    cN: nC[i], iN: nI[i], tN: nT[i], pN: nP[i], cCN: nCC[i], iCN: nIC[i], tCN: nTC[i], pCN: nPC[i],
  }));
  return { ...site, data, summary, hasData: curr.some(r => r.clicks > 0 || r.impressions > 0) };
}

const splitWindows = (daily: Daily[], start: string, curEnd: string, prevStart: string, prevEnd: string) => ({
  curr: daily.filter(d => d.date >= start && d.date <= curEnd),
  prev: daily.filter(d => d.date >= prevStart && d.date <= prevEnd),
});

// ── Persistent cache (raw SQL so it works right after `prisma db push`, before generate) ──
export async function readCache(userId: string, engine: string, period: string): Promise<{ sites: EngineSite[]; cachedAt: string } | null> {
  try {
    const rows = await rawQuery<{ data: string; updatedAt: string | Date }[]>(`SELECT data, updatedAt FROM "EnginePortfolioCache" WHERE userId = ? AND engine = ? AND period = ?`, userId, engine, period);
    if (!rows?.[0]?.data) return null;
    return { sites: JSON.parse(rows[0].data), cachedAt: new Date(rows[0].updatedAt).toISOString() };
  } catch { return null; }
}
// Keep a site's last-known-good data if this rebuild came back empty for it (transient
// timeout/429). A site that previously had data never regresses to a blank card.
// Entries the pool gave up on stay `undefined` — the map is probed with undefined keys for them.
async function mergeSticky(userId: string, engine: string, period: string, fresh: (EngineSite | undefined)[]): Promise<(EngineSite | undefined)[]> {
  const prev = await readCache(userId, engine, period);
  if (!prev?.sites?.length) return fresh;
  const prevByKey = new Map<string | undefined, EngineSite>();
  for (const s of prev.sites) if (s?.hasData) { prevByKey.set(s.id, s); if (s.url) prevByKey.set(s.url, s); }
  return fresh.map(s => (s?.hasData ? s: (prevByKey.get(s?.id) ?? prevByKey.get(s?.url) ?? s)));
}

async function writeCache(userId: string, engine: string, period: string, sites: (EngineSite | undefined)[]): Promise<void> {
  try {
    const id = (globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2)) as string;
    await runUpsert({
      table: "EnginePortfolioCache",
      conflict: ["userId", "engine", "period"],
      values: { id, userId, engine, period, data: JSON.stringify(sites), updatedAt: new Date().toISOString() },
      update: { data: "set", updatedAt: "set" },
    });
  } catch { /* cache write is best-effort */ }
}

/** The calendar window a period stands for, and the key its snapshot is stored under. */
export interface EngineWindow { key: string; days: number; start: string; curEnd: string; prevStart: string; prevEnd: string }

// A custom range is resolved once here: the engines speak calendar strings, so the window's
// own resolved strings travel with it. The comparison is always the immediately-previous
// window of the same length — engine tabs have no comparison modes. A "custom" period with
// missing/invalid dates (hand-edited URL; the UI never sends one) degrades to the plain 28d
// preset path.
export function engineWindow(period: string, startParam?: string | null, endParam?: string | null, now = new Date()): EngineWindow {
  const customWin = period === "custom" ? resolveWindow("custom", startParam, endParam) : null;
  const isCustom = !!(customWin?.startStr && customWin?.endStr);
  const key = isCustom ? `custom:${customWin!.startStr}:${customWin!.endStr}` : period;
  const days = isCustom ? customWin!.days : periodToDays(period);
  const curEnd = isCustom ? customWin!.endStr! : dstr(now);
  const start = isCustom ? customWin!.startStr! : dstr(new Date(now.getTime() - (days - 1) * 86_400_000));
  const startDate = new Date(`${start}T00:00:00Z`);
  const prevEnd = isCustom ? dstr(new Date(startDate.getTime() - 86_400_000)) : dstr(new Date(now.getTime() - days * 86_400_000));
  const prevStart = isCustom ? dstr(new Date(startDate.getTime() - days * 86_400_000)) : dstr(new Date(now.getTime() - (2 * days - 1) * 86_400_000));
  return { key, days, start, curEnd, prevStart, prevEnd };
}

export type EngineRebuild =
  | { status: "noKey" }
  /** `kept`: sites that came back empty this time and kept their last good data. */
  | { status: "ok"; sites: (EngineSite | undefined)[]; cachedAt: string; kept: number }
  /** Not one site could be listed because every account's listing call failed. Nothing was written. */
  | { status: "failed"; reason: string };

/**
 * Rebuild one engine's portfolio for one period from the live APIs and store it.
 *
 * A rebuild that cannot list a single site because every account's listing call failed (bad
 * key, outage, throttle), or got an empty list where a snapshot already had sites, writes
 * nothing: storing its empty result would wipe the last good snapshot, which is what the
 * dashboard would then show until the next successful rebuild.
 */
export async function rebuildEnginePortfolio(userId: string, engine: Engine, period: string, startParam?: string | null, endParam?: string | null): Promise<EngineRebuild> {
  const { key: cacheKey, days, start, curEnd, prevStart, prevEnd } = engineWindow(period, startParam, endParam);

  const settings = await getOwnerSettings(userId);
  const keys = listEngineKeys(settings, engine);
  if (!keys.length) return { status: "noKey" };

  // Match engine sites to DB sites by domain so tags/favorites carry over.
  const dbSites = await prisma.site.findMany({ where: { userId }, select: { id: true, url: true, tags: true } });
  const dbByDomain = new Map<string, EngineSiteBase>(dbSites.map((s): [string, EngineSiteBase] => [clean(s.url).replace(/^www\./, "").toLowerCase(), s]));
  const makeSite = (url: string) => {
    const dom = clean(url).replace(/^www\./, "").toLowerCase();
    const db = dbByDomain.get(dom);
    return db ? { id: db.id, url: db.url, tags: db.tags } : { id: `${engine}:${dom}`, url, tags: null };
  };
  // Why the last account listing failed, if one did — the difference between "this account
  // has no sites" and "we could not ask".
  let listingError: string | null = null;
  const save = async (fresh: (EngineSite | undefined)[]): Promise<EngineRebuild> => {
    // An empty listing is also how a throttled engine answers; it never replaces a snapshot that had sites.
    if (!fresh.length && (await readCache(userId, engine, cacheKey))?.sites?.length) {
      return { status: "failed", reason: `${engine === "bing" ? "Bing" : "Yandex"} returned no sites` };
    }
    const sites = await mergeSticky(userId, engine, cacheKey, fresh);
    await writeCache(userId, engine, cacheKey, sites);
    return { status: "ok", sites, cachedAt: new Date().toISOString(), kept: sites.filter((s, i) => s !== fresh[i]).length };
  };

  if (engine === "bing") {
    // 1) Enumerate verified sites for each Bing key. 2) Fetch traffic per site with its key.
    const targets: { url: string; key: string }[] = [];
    const seen = new Set<string>();
    await Promise.all(keys.map(async (key) => {
      try {
        const r = await fetchRetry(`https://ssl.bing.com/webmaster/api.svc/json/GetUserSites?apikey=${encodeURIComponent(key)}`);
        if (!r || !r.ok) { listingError = r ? `HTTP ${r.status}` : "no usable response (network, 429 or 5xx)"; return; }
        const d: BingSiteRow[] = (await r.json())?.d ?? [];
        for (const s of d) {
          const url = String(s.Url ?? s.url ?? "");
          const dom = clean(url).replace(/^www\./, "").toLowerCase();
          if (url && !seen.has(dom)) { seen.add(dom); targets.push({ url, key }); }
        }
      } catch { listingError = "unreadable response"; /* skip this key */ }
    }));
    if (!targets.length && listingError) return { status: "failed", reason: `no sites listed by Bing: ${listingError}` };

    // Low concurrency + empty-retry to stay under Bing's throttle. Per site: traffic stats for
    // the daily series; then — only when the site actually has traffic — one query-stats call
    // for the impression-weighted avg position (Bing's daily AvgImpressionPosition is often 0,
    // so the reliable position comes from queries, exactly like the per-site engine view).
    const res = await pool(targets, 3, async ({ url, key }) => {
      const dom = clean(url);
      const api = (method: string) => `https://ssl.bing.com/webmaster/api.svc/json/${method}?siteUrl=${encodeURIComponent(`https://${dom}/`)}&apikey=${encodeURIComponent(key)}`;
      const j = await fetchNonEmpty(api("GetRankAndTrafficStats"), {}, (x: BingEnvelope<BingTrafficRow>) => !((x?.d ?? []).length));
      const rows: BingTrafficRow[] = j?.d ?? [];
      const daily: Daily[] = rows.map(x => {
        const clicks = Number(x.Clicks) || 0, impressions = Number(x.Impressions) || 0;
        const posv = Number(x.AvgImpressionPosition ?? x.AvgClickPosition ?? 0);
        return { date: parseBingDate(x.Date), clicks, impressions, ctr: impressions ? clicks / impressions : 0, position: posv > 0 ? posv : 0 };
      }).sort((a, b) => a.date.localeCompare(b.date));
      const { curr, prev } = splitWindows(daily, start, curEnd, prevStart, prevEnd);
      const payload = buildPayload(makeSite(url), curr, prev, days);
      // Avg position from query stats (weighted by impressions) when the series lacks it.
      if (payload.hasData && payload.summary && !payload.summary.position.value) {
        const qj = await fetchNonEmpty(api("GetQueryStats"), {}, (x: BingEnvelope<BingQueryRow>) => !((x?.d ?? []).length));
        let ws = 0, wi = 0;
        for (const q of (qj?.d ?? [])) { const p = Number(q.AvgImpressionPosition ?? q.AvgClickPosition ?? 0); const im = Number(q.Impressions) || 0; if (p > 0 && im > 0) { ws += p * im; wi += im; } }
        if (wi > 0) payload.summary.position.value = +(ws / wi).toFixed(1);
      }
      return payload;
    });
    return save(res.filter(Boolean));
  }

  // Yandex: for each token, resolve user + hosts, then one history call per verified host.
  const BASE = "https://api.webmaster.yandex.net/v4";
  const targets: { url: string; token: string; uid: string | number; hostId: string }[] = [];
  const seen = new Set<string>();
  await Promise.all(keys.map(async (token) => {
    const headers = { Authorization: `OAuth ${token}`, "Content-Type": "application/json" };
    const yGet = async (path: string) => { const r = await fetchRetry(`${BASE}${path}`, { headers }); return r && r.ok ? r.json() : null; };
    try {
      const user = await yGet("/user/") as YandexUser | null;
      if (!user?.user_id) { listingError = "compte inaccessible"; return; }
      const hostsBody = await yGet(`/user/${user.user_id}/hosts/`) as YandexHostsBody | null;
      if (!hostsBody) listingError = "liste des sites inaccessible";
      for (const h of (hostsBody?.hosts ?? [])) {
        if (!h?.host_id) continue;
        const url = String(h.ascii_host_url ?? h.unicode_host_url ?? "");
        const dom = clean(url).replace(/^www\./, "").toLowerCase();
        if (url && !seen.has(dom)) { seen.add(dom); targets.push({ url, token, uid: user.user_id, hostId: h.host_id }); }
      }
    } catch { listingError = "unreadable response"; /* skip this token */ }
  }));
  if (!targets.length && listingError) return { status: "failed", reason: `no sites listed by Yandex: ${listingError}` };

  const res = await pool(targets, 3, async ({ url, token, uid, hostId }) => {
    const headers = { Authorization: `OAuth ${token}`, "Content-Type": "application/json" };
    const path = `${BASE}/user/${uid}/hosts/${encodeURIComponent(hostId)}/search-queries/all/history/?query_indicator=TOTAL_SHOWS&query_indicator=TOTAL_CLICKS&query_indicator=AVG_SHOW_POSITION&date_from=${prevStart}&date_to=${curEnd}`;
    const j = await fetchNonEmpty(path, { headers }, (x: YandexHistoryBody) => {
      const i: YandexHistoryIndicators = x?.indicators ?? {};
      return !((i.TOTAL_SHOWS ?? []).length || (i.TOTAL_CLICKS ?? []).length);
    });
    if (!j) return { ...makeSite(url), data: [], summary: null, hasData: false };
    const ind: YandexHistoryIndicators = j.indicators ?? {};
    const byDate = new Map<string, Daily>();
    const get = (d: string) => byDate.get(d) ?? { date: d, clicks: 0, impressions: 0, ctr: 0, position: 0 };
    for (const p of ind.TOTAL_SHOWS ?? []) { const d = String(p.date).slice(0, 10); byDate.set(d, { ...get(d), impressions: Math.round(p.value ?? 0) }); }
    for (const p of ind.TOTAL_CLICKS ?? []) { const d = String(p.date).slice(0, 10); byDate.set(d, { ...get(d), clicks: Math.round(p.value ?? 0) }); }
    for (const p of ind.AVG_SHOW_POSITION ?? []) { const d = String(p.date).slice(0, 10); const v = Number(p.value); byDate.set(d, { ...get(d), position: isFinite(v) && v > 0 ? v : 0 }); }
    const daily = [...byDate.values()].map(x => ({ ...x, ctr: x.impressions ? x.clicks / x.impressions : 0 })).sort((a, b) => a.date.localeCompare(b.date));
    const { curr, prev } = splitWindows(daily, start, curEnd, prevStart, prevEnd);
    return buildPayload(makeSite(url), curr, prev, days);
  });
  return save(res.filter(Boolean));
}

// ── The daily refresh (run by syncScheduler.ts right after the scheduled Google sync) ──

// Which periods are rebuilt every day: 7d is the dashboard's default period (page.tsx), 28d is
// also what MCP get_engine_performance reads by default, 3m is the long view. Every other preset
// and every custom range is still rebuilt by the Sync button, for the window on screen. Three
// periods keep the daily load to about 3 × (1 + sites) Bing calls, plus one query-stats call per
// site whose daily series lacks a position. Named in the autoSyncNote copy of every locale.
export const ENGINE_CRON_PERIODS: readonly string[] = ["7d", "28d", "3m"];
/** Gap between two rebuilds, so ~20 Bing sites × 3 periods never arrive as one burst. */
const ENGINE_CRON_PAUSE_MS = 45_000;

export interface EngineRefreshOutcome { engine: Engine; period: string; ok: boolean; sites?: number; reason?: string }

/**
 * Rebuild every daily period of every engine this user has keys for — one rebuild at a time,
 * with a pause between rebuilds. A period that fails is logged and leaves its previous snapshot
 * in place; it never stops the periods after it.
 */
export async function refreshEnginePortfolios(userId: string, opts: { periods?: readonly string[]; pauseMs?: number } = {}): Promise<EngineRefreshOutcome[]> {
  const periods = opts.periods ?? ENGINE_CRON_PERIODS;
  const pauseMs = opts.pauseMs ?? ENGINE_CRON_PAUSE_MS;
  const settings = await getOwnerSettings(userId);
  const engines = (["bing", "yandex"] as const).filter(e => listEngineKeys(settings, e).length > 0);
  const outcomes: EngineRefreshOutcome[] = [];
  if (!engines.length) return outcomes;

  const startedAt = Date.now();
  console.log(`[engine-cron] refreshing ${engines.join(" + ")} (${periods.join(", ")}) for user ${userId}`);
  for (const engine of engines) {
    for (const period of periods) {
      if (outcomes.length) await sleep(pauseMs);
      let reason: string;
      try {
        const r = await rebuildEnginePortfolio(userId, engine, period);
        if (r.status === "ok") {
          outcomes.push({ engine, period, ok: true, sites: r.sites.length });
          console.log(`[engine-cron] ${engine} ${period}: ${r.sites.length} sites, OK${r.kept ? ` (${r.kept} carried over from the previous snapshot)` : ""}`);
          continue;
        }
        reason = r.status === "noKey" ? "key removed meanwhile" : r.reason;
      } catch (e) {
        // Redacted: an error message can carry a request URL, and Bing's key travels in it.
        reason = redactText(e instanceof Error ? e.message : String(e));
      }
      outcomes.push({ engine, period, ok: false, reason });
      console.warn(`[engine-cron] ${engine} ${period}: failed (${reason}), previous snapshot kept`);
    }
  }
  const failed = outcomes.filter(o => !o.ok).length;
  console.log(`[engine-cron] finished in ${Math.round((Date.now() - startedAt) / 1000)} s: ${outcomes.length - failed} OK, ${failed} failed`);
  return outcomes;
}
