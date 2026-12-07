// Database reads behind /chains and the list_chains / get_chain MCP tools. The route and the tools
// call exactly these functions, so the page and an agent always see the same numbers.
//
// Traffic comes from the site-level web-search rollup only (url='' AND query='' AND
// searchType='web'). DailyMetric also holds a rollup per other search type, per-page rows and a
// 90-day query×page summary; summing them together counts the same clicks several times.

import { rawQuery, dayExpr } from "@/lib/db/raw";
import { prisma } from "@/lib/prisma";
import { listUserMoves } from "@/lib/siteMoves/store";
import { recovery, type DayClicks, type Recovery, type SiteMoveRow } from "@/lib/siteMoves/chain";
import { toMetrics, sumOf, lastDaysWindow, previousDayWindow, type DayWindow, type MetricSum } from "@/lib/gsc/performance";
import { localYmd, shiftYmd } from "@/lib/periodWindow";
import { groupChains, deltaPct, switchSuggestions, type ChainGroup } from "./overview";
import { buildStackedSeries } from "./series";
import { chainColor, REST_COLOR } from "./palette";

export type ChainsPeriod = "7d" | "28d" | "90d";
export const CHAINS_PERIODS: readonly ChainsPeriod[] = ["7d", "28d", "90d"];
const PERIOD_DAYS: Record<ChainsPeriod, number> = { "7d": 7, "28d": 28, "90d": 90 };

export const normalizePeriod = (p: unknown): ChainsPeriod =>
  (CHAINS_PERIODS as readonly string[]).includes(String(p)) ? (p as ChainsPeriod) : "28d";
export const normalizeMetric = (m: unknown): "clicks" | "impressions" => (m === "impressions" ? "impressions" : "clicks");
/** A positive integer or "all"; anything else is 12. */
export function normalizeLimit(v: unknown): number | "all" {
  if (v === "all") return "all";
  const n = typeof v === "number" ? v : /^\d+$/.test(String(v ?? "")) ? parseInt(String(v), 10) : NaN;
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : 12;
}

/** The current window and the equally long one before it. Whole days, ending 2 days before today —
 *  where Search Console's numbers are final. */
export function chainsWindows(period: string, now = new Date()): { curr: DayWindow; prev: DayWindow } {
  const n = PERIOD_DAYS[period as ChainsPeriod] ?? 28;
  const curr = lastDaysWindow(n, now);
  return { curr, prev: previousDayWindow(curr) };
}

export interface RollupDay { day: string; clicks: number; impressions: number; posw: number }

const CHUNK = 500;

/** Daily totals per site: web-search rollup rows only (url='' AND query='' AND searchType='web').
 *  Every requested id gets an entry, empty when it has no rows. */
export async function dailyRollup(siteIds: string[], from: string): Promise<Map<string, RollupDay[]>> {
  const out = new Map<string, RollupDay[]>(siteIds.map(id => [id, []]));
  for (let i = 0; i < siteIds.length; i += CHUNK) {
    const ids = siteIds.slice(i, i + CHUNK);
    const rows = await rawQuery<{ siteId: string; day: string; clicks: unknown; impressions: unknown; posw: unknown }[]>(
      `SELECT "siteId", ${dayExpr("date")} AS day,
              SUM("clicks") AS clicks, SUM("impressions") AS impressions, SUM("position" * "impressions") AS posw
       FROM "DailyMetric"
       WHERE "siteId" IN (${ids.map(() => "?").join(",")}) AND "date" >= ? AND "url" = '' AND "query" = '' AND "searchType" = 'web'
       GROUP BY "siteId", day ORDER BY day ASC`,
      ...ids, new Date(`${from}T00:00:00Z`),
    );
    for (const r of rows) {
      out.get(r.siteId)?.push({ day: String(r.day), clicks: Number(r.clicks ?? 0), impressions: Number(r.impressions ?? 0), posw: Number(r.posw ?? 0) });
    }
  }
  return out;
}

export type Metrics = ReturnType<typeof toMetrics>;

const inWindow = (rows: RollupDay[], w: DayWindow) => rows.filter(r => r.day >= w.from && r.day <= w.to);

/** Metrics of a set of sites over a window; null when not one of them has a row in it. */
function metricsOf(daily: Map<string, RollupDay[]>, ids: string[], w: DayWindow): Metrics | null {
  const rows: MetricSum[] = [];
  for (const id of ids) rows.push(...inWindow(daily.get(id) ?? [], w));
  return rows.length ? toMetrics(sumOf(rows)) : null;
}

const asClicks = (daily: Map<string, RollupDay[]>): Map<string, DayClicks[]> =>
  new Map([...daily].map(([id, rows]) => [id, rows.map(r => ({ day: r.day, clicks: r.clicks }))]));

export interface ChainSite { id: string; url: string; hidden: boolean; archived: boolean }
export type ChainMove = SiteMoveRow & { fromUrl: string; toUrl: string };

export interface ChainSummary {
  id: string;
  sites: ChainSite[];
  moves: ChainMove[];
  lastMoveDate: string | null;
  movesInPeriod: number;
  curr: Metrics | null;
  prev: Metrics | null;
}

export interface ChainsOverview {
  period: ChainsPeriod;
  window: { curr: DayWindow; prev: DayWindow };
  totals: { curr: Metrics | null; prev: Metrics | null };
  movesInPeriod: number;
  chains: ChainSummary[];
  unchained: { id: string; url: string; curr: Metrics | null; prev: Metrics | null }[];
  hiddenUnchainedCount: number;
  suggestions: { fromSiteId: string; fromUrl: string; toSiteId: string; toUrl: string; date: string }[];
}

export interface ScopeSite {
  id: string; url: string; color: string;
  curr: Metrics | null; prev: Metrics | null; deltaPct: number | null;
  hidden: boolean; archived: boolean;
}

export interface ChainScope {
  kind: "chain" | "unchained";
  id: string | null;
  metric: "clicks" | "impressions";
  window: { curr: DayWindow; prev: DayWindow };
  sites: ScopeSite[];
  series: Array<Record<string, number | string>>;
  shown: number;
  restCount: number;
  markers: string[];
  moves: (ChainMove & { recovery: Recovery })[];
}

type SiteRow = { id: string; url: string; hidden: boolean; archivedAt: Date | null };

const isLive = (s: SiteRow) => !s.hidden && s.archivedAt == null;

const loadSites = (userId: string): Promise<SiteRow[]> =>
  prisma.site.findMany({ where: { userId }, select: { id: true, url: true, hidden: true, archivedAt: true } });

/** Moves dated inside the current window, up to today (a move can be newer than the last final day). */
const movesInPeriodOf = (moves: SiteMoveRow[], from: string, today: string) =>
  moves.filter(m => m.date >= from && m.date <= today).length;

/** Overview: every chain, sites without a chain, sums over the period, recognised moves. */
export async function portfolioChains(userId: string, period: string): Promise<ChainsOverview | { needsDbPush: true }> {
  const sites = await loadSites(userId);
  const moves = await listUserMoves(userId);
  if (moves === null) return { needsDbPush: true };

  const now = new Date();
  const today = localYmd(now);
  const p = normalizePeriod(period);
  const w = chainsWindows(p, now);
  // The move detector looks ~150 days back; the windows may reach further on 90d.
  const detectFrom = shiftYmd(today, -150);
  const from = w.prev.from < detectFrom ? w.prev.from : detectFrom;
  const daily = await dailyRollup(sites.map(s => s.id), from);

  const byId = new Map(sites.map(s => [s.id, s]));
  const urlOf = (id: string) => byId.get(id)?.url ?? id;
  const withUrls = (m: SiteMoveRow): ChainMove => ({ ...m, fromUrl: urlOf(m.fromSiteId), toUrl: urlOf(m.toSiteId) });

  const groups = groupChains(moves);
  const inChain = new Set<string>();
  const chains: ChainSummary[] = groups.map(g => {
    for (const id of g.siteIds) inChain.add(id);
    return {
      id: g.id,
      sites: g.siteIds.map(id => {
        const s = byId.get(id);
        return { id, url: s?.url ?? id, hidden: !!s?.hidden, archived: s?.archivedAt != null };
      }),
      moves: g.moves.map(withUrls),
      lastMoveDate: g.moves.length ? g.moves[g.moves.length - 1].date : null,
      movesInPeriod: movesInPeriodOf(g.moves, w.curr.from, today),
      curr: metricsOf(daily, g.siteIds, w.curr),
      prev: metricsOf(daily, g.siteIds, w.prev),
    };
  });

  const unchained = sites
    .filter(s => isLive(s) && !inChain.has(s.id))
    .map(s => ({ id: s.id, url: s.url, curr: metricsOf(daily, [s.id], w.curr), prev: metricsOf(daily, [s.id], w.prev) }))
    .sort((a, b) => {
      if (a.curr == null || b.curr == null) return a.curr == null ? (b.curr == null ? a.url.localeCompare(b.url) : 1) : -1;
      return b.curr.clicks - a.curr.clicks || a.url.localeCompare(b.url);
    });
  const hiddenUnchainedCount = sites.filter(s => !isLive(s) && !inChain.has(s.id)).length;

  const chainIds = [...inChain];
  const suggestions = switchSuggestions(asClicks(daily), moves, w.curr.to).map(s => ({
    fromSiteId: s.fromSiteId, fromUrl: urlOf(s.fromSiteId), toSiteId: s.toSiteId, toUrl: urlOf(s.toSiteId), date: s.date,
  }));

  return {
    period: p,
    window: w,
    totals: { curr: metricsOf(daily, chainIds, w.curr), prev: metricsOf(daily, chainIds, w.prev) },
    movesInPeriod: chains.reduce((a, c) => a + c.movesInPeriod, 0),
    chains,
    unchained,
    hiddenUnchainedCount,
    suggestions,
  };
}

const daysOf = (w: DayWindow) => Array.from({ length: w.days }, (_, i) => shiftYmd(w.from, i));

/** The chain (by its head site id) that contains `siteId`, if any. */
export function chainOfSite(groups: ChainGroup[], siteId: string): ChainGroup | null {
  return groups.find(g => g.siteIds.includes(siteId)) ?? null;
}

/** One scope: a chain (its head site id) or "unchained" — the live sites without a chain. */
export async function chainScope(
  userId: string, scope: string, period: string, metric: "clicks" | "impressions", limit: number | "all",
): Promise<ChainScope | null> {
  const moves = await listUserMoves(userId);
  if (moves === null) return null;
  const sites = await loadSites(userId);
  const byId = new Map(sites.map(s => [s.id, s]));
  const groups = groupChains(moves);

  let group: ChainGroup | null = null;
  let ids: string[];
  if (scope === "unchained") {
    const inChain = new Set(groups.flatMap(g => g.siteIds));
    ids = sites.filter(s => isLive(s) && !inChain.has(s.id)).map(s => s.id);
  } else {
    group = groups.find(g => g.id === scope) ?? null;
    if (!group) return null;
    ids = group.siteIds;
  }

  const now = new Date();
  const today = localYmd(now);
  const m = normalizeMetric(metric);
  const w = chainsWindows(period, now);
  const daily = await dailyRollup(ids, w.prev.from);

  const sumMetric = (id: string, win: DayWindow) => inWindow(daily.get(id) ?? [], win).reduce((a, r) => a + r[m], 0);
  const order = [...ids].sort((a, b) => sumMetric(b, w.curr) - sumMetric(a, w.curr) || (byId.get(a)?.url ?? a).localeCompare(byId.get(b)?.url ?? b));
  const perSite = new Map(ids.map(id => [id, new Map(inWindow(daily.get(id) ?? [], w.curr).map(r => [r.day, r[m]]))]));
  // The metric order decides WHO gets a column; a chain then stacks and colours its columns in
  // chain order (head at the bottom), like the site page's chain modal, so one domain has the same
  // colour in both places.
  const picked = buildStackedSeries(daysOf(w.curr), perSite, order, limit);
  const chartOrder = group ? [...group.siteIds.filter(id => picked.shown.includes(id)), ...order.filter(id => !picked.shown.includes(id))] : order;
  const stacked = group ? buildStackedSeries(daysOf(w.curr), perSite, chartOrder, picked.shown.length) : picked;
  const pos = new Map(stacked.shown.map((id, i) => [id, group ? group.siteIds.indexOf(id) : i]));

  // A chain reads in chain order (head → last); the unchained list by the metric.
  const listOrder = group ? ids : order;
  const scopeSites: ScopeSite[] = listOrder.map(id => {
    const s = byId.get(id);
    const curr = metricsOf(daily, [id], w.curr);
    const prev = metricsOf(daily, [id], w.prev);
    return {
      id, url: s?.url ?? id,
      color: pos.has(id) ? chainColor(pos.get(id)!) : REST_COLOR,
      curr, prev,
      deltaPct: curr && prev ? deltaPct(curr[m], prev[m]) : null,
      hidden: !!s?.hidden, archived: s?.archivedAt != null,
    };
  });

  let scopeMoves: ChainScope["moves"] = [];
  let markers: string[] = [];
  if (group && group.moves.length) {
    // The recovery baseline is the 28 days BEFORE a move, which the period window may not cover.
    const rec = await dailyRollup(ids, shiftYmd(group.moves[0].date, -28));
    const clicks = asClicks(rec);
    const urlOf = (id: string) => byId.get(id)?.url ?? id;
    scopeMoves = group.moves.map(mv => ({
      ...mv, fromUrl: urlOf(mv.fromSiteId), toUrl: urlOf(mv.toSiteId),
      recovery: recovery(clicks.get(mv.fromSiteId) ?? [], clicks.get(mv.toSiteId) ?? [], mv.date, today),
    }));
    markers = group.moves.map(mv => mv.date).filter(d => d >= w.curr.from && d <= w.curr.to);
  }

  return {
    kind: group ? "chain" : "unchained",
    id: group ? group.id : null,
    metric: m,
    window: w,
    sites: scopeSites,
    series: stacked.series,
    shown: stacked.shown.length,
    restCount: stacked.restCount,
    markers,
    moves: scopeMoves,
  };
}

/**
 * The whole /api/chains answer: the overview, plus `scope` when one was asked for (`scope: null`
 * and `scopeError: "not_found"` when it does not exist). Route and MCP tools share it.
 */
export async function chainsResponse(
  userId: string,
  q: { period?: unknown; scope?: string | null; metric?: unknown; limit?: unknown },
): Promise<(ChainsOverview & { scope?: ChainScope | null; scopeError?: "not_found" }) | { needsDbPush: true }> {
  const period = normalizePeriod(q.period);
  const overview = await portfolioChains(userId, period);
  if ("needsDbPush" in overview) return overview;
  if (!q.scope) return overview;
  const scope = await chainScope(userId, q.scope, period, normalizeMetric(q.metric), normalizeLimit(q.limit));
  return scope ? { ...overview, scope } : { ...overview, scope: null, scopeError: "not_found" };
}
