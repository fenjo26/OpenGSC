// Generative AI performance — clicks and impressions Search Console attributes to AI Overviews
// and AI Mode (`scope: "generativeAi"` on searchAnalytics.query).
//
// What the API does and does not do (checked against the live API by others on 2026-12-09, and
// consistent with the reference):
//   • only `type` web, webMultimodal and discover accept the scope;
//   • rows carry clicks, impressions and ctr — never position;
//   • grouping by query or searchAppearance, and filtering by query, are 400s — so there is no
//     "which keywords" view of AI traffic, only date × page / country / device;
//   • before 2026-05-18 the answer is an empty 200, the same shape as "no AI impressions", so the
//     history boundary is decided by date here, never inferred from an empty answer;
//   • Discover answers "no data" with an all-zero row, web with no rows at all.
// Totals use aggregationType byProperty (Search Console's own report shows the property figure; a
// page-level sum runs slightly higher). Discover refuses byProperty.
//
// Pure helpers first (shared by the sync, the API and tests), Prisma readers after.

import { prisma } from "@/lib/prisma";

export const AI_HISTORY_START = "2026-05-18";
export const AI_SEARCH_TYPES = ["web", "webMultimodal", "discover"] as const;
export type AiSearchType = (typeof AI_SEARCH_TYPES)[number];
export type AiDimension = "page" | "country" | "device";
/** Row-kinds stored in AiDailyMetric.dimension. */
export type AiRowKind = "total" | "overall" | AiDimension;

export function parseAiType(raw: string | null | undefined): AiSearchType {
  return (AI_SEARCH_TYPES as readonly string[]).includes(raw ?? "") ? (raw as AiSearchType) : "web";
}

// ── Creator profiles ─────────────────────────────────────────────────────────
// Search Console lists YouTube / Instagram / TikTok / X creator profiles next to websites. They
// have performance data but no host, sitemaps or URL inspection, so they must never become a Site.

export const CREATOR_PREFIX = "sc-creator-profile:";

export function isCreatorProfile(siteUrl: string | null | undefined): boolean {
  return typeof siteUrl === "string" && siteUrl.startsWith(CREATOR_PREFIX);
}

export function creatorPlatform(siteUrl: string): string {
  const host = siteUrl.slice(CREATOR_PREFIX.length).replace(/^https?:\/\//, "").split("/")[0].toLowerCase();
  if (host.includes("youtube")) return "youtube";
  if (host.includes("instagram")) return "instagram";
  if (host.includes("tiktok")) return "tiktok";
  if (host === "x.com" || host.endsWith(".x.com") || host.includes("twitter")) return "x";
  return host || "unknown";
}

/** The profile's display label: the part after the prefix, without a scheme. */
export function creatorLabel(siteUrl: string): string {
  return siteUrl.slice(CREATOR_PREFIX.length).replace(/^https?:\/\//, "").replace(/\/$/, "");
}

// ── Request shape ────────────────────────────────────────────────────────────

export interface AiRequestOpts {
  startDate: string;
  endDate: string;
  type: AiSearchType;
  /** Dimensions after `date` — none for the daily total. */
  dimension?: AiDimension;
  scope?: "generativeAi" | "overall";
  rowLimit?: number;
  startRow?: number;
}

/**
 * The searchAnalytics.query body. `type` (not the legacy `searchType`) because webMultimodal
 * exists only under the new name; `scope` is not in googleapis' typings yet, hence the plain
 * record the caller casts.
 */
export function aiRequestBody(o: AiRequestOpts): Record<string, unknown> {
  const dimensions = o.dimension ? ["date", o.dimension] : ["date"];
  const byProperty = o.type !== "discover" && o.dimension !== "page";
  return {
    startDate: o.startDate,
    endDate: o.endDate,
    type: o.type,
    scope: o.scope ?? "generativeAi",
    dimensions,
    ...(byProperty ? { aggregationType: "byProperty" } : {}),
    rowLimit: o.rowLimit ?? 25_000,
    ...(o.startRow ? { startRow: o.startRow } : {}),
    dataState: "all",
  };
}

export interface GscRow { keys?: string[] | null; clicks?: number | null; impressions?: number | null }
export interface AiRow { date: string; key: string; clicks: number; impressions: number }

/** Drop the all-zero placeholder rows (Discover's "no data") and rows without a date. */
export function cleanAiRows(rows: GscRow[] | null | undefined): AiRow[] {
  const out: AiRow[] = [];
  for (const r of rows ?? []) {
    const date = r.keys?.[0];
    if (!date) continue;
    const clicks = r.clicks ?? 0;
    const impressions = r.impressions ?? 0;
    if (clicks <= 0 && impressions <= 0) continue;
    out.push({ date, key: r.keys?.[1] ?? "", clicks, impressions });
  }
  return out;
}

/** The first day worth asking Google for: never before the AI history start. */
export function clampAiStart(startStr: string): string {
  return startStr < AI_HISTORY_START ? AI_HISTORY_START : startStr;
}

// ── Readers ──────────────────────────────────────────────────────────────────

export const ymd = (d: Date) => d.toISOString().slice(0, 10);

export function pctChange(curr: number, prev: number): number | null {
  if (prev <= 0) return null;
  return Math.round(((curr - prev) / prev) * 1000) / 10;
}

export function share(part: number, whole: number): number | null {
  if (whole <= 0) return null;
  return Math.round((part / whole) * 1000) / 10;
}

export interface AiWindow { start: Date; end: Date }

export interface AiTotals {
  clicks: number;
  impressions: number;
  ctr: number | null;
  overallClicks: number;
  overallImpressions: number;
  clickShare: number | null;
  impressionShare: number | null;
}

function totalsOf(ai: { clicks: number; impressions: number }, overall: { clicks: number; impressions: number }): AiTotals {
  return {
    clicks: ai.clicks,
    impressions: ai.impressions,
    ctr: ai.impressions > 0 ? Math.round((ai.clicks / ai.impressions) * 10000) / 100 : null,
    overallClicks: overall.clicks,
    overallImpressions: overall.impressions,
    clickShare: share(ai.clicks, overall.clicks),
    impressionShare: share(ai.impressions, overall.impressions),
  };
}

/** Does the window reach back past the first day Google keeps AI data for? */
export function beforeHistory(w: AiWindow): boolean {
  return ymd(w.start) < AI_HISTORY_START;
}

export interface AiSiteRow {
  siteId: string;
  clicks: number;
  impressions: number;
  overallClicks: number;
  clickShare: number | null;
  prevClicks: number;
  prevImpressions: number;
  clicksChange: number | null;
  impressionsChange: number | null;
}

/**
 * Per-site AI totals for the window and its comparison window — what dashboard cards and the
 * portfolio sort read. Two grouped reads (total + overall) per window, however many sites.
 */
export async function aiSiteTotals(siteIds: string[], type: AiSearchType, w: AiWindow, prev: AiWindow | null): Promise<Map<string, AiSiteRow>> {
  const out = new Map<string, AiSiteRow>();
  if (siteIds.length === 0) return out;
  const grouped = (win: AiWindow, dimension: "total" | "overall") =>
    prisma.aiDailyMetric.groupBy({
      by: ["siteId"],
      where: { siteId: { in: siteIds }, searchType: type, dimension, date: { gte: win.start, lte: win.end } },
      _sum: { clicks: true, impressions: true },
    });
  const [cur, curAll, prv] = await Promise.all([
    grouped(w, "total"),
    grouped(w, "overall"),
    prev ? grouped(prev, "total") : Promise.resolve([] as Awaited<ReturnType<typeof grouped>>),
  ]);
  const allBy = new Map(curAll.map(r => [r.siteId, r._sum.clicks ?? 0]));
  const prevBy = new Map(prv.map(r => [r.siteId, { c: r._sum.clicks ?? 0, i: r._sum.impressions ?? 0 }]));
  for (const r of cur) {
    const clicks = r._sum.clicks ?? 0;
    const impressions = r._sum.impressions ?? 0;
    const p = prevBy.get(r.siteId) ?? { c: 0, i: 0 };
    const overallClicks = allBy.get(r.siteId) ?? 0;
    out.set(r.siteId, {
      siteId: r.siteId,
      clicks, impressions, overallClicks,
      clickShare: share(clicks, overallClicks),
      prevClicks: p.c, prevImpressions: p.i,
      // A comparison window that sits before the history start has no data by construction —
      // the change is unknown, not +∞.
      clicksChange: prev && !beforeHistory(prev) ? pctChange(clicks, p.c) : null,
      impressionsChange: prev && !beforeHistory(prev) ? pctChange(impressions, p.i) : null,
    });
  }
  return out;
}

export interface AiBreakdownRow { siteId: string; key: string; clicks: number; impressions: number; ctr: number | null }

export interface AiReport {
  type: AiSearchType;
  historyStart: string;
  window: { start: string; end: string; beforeHistory: boolean };
  previous: { start: string; end: string; beforeHistory: boolean } | null;
  totals: AiTotals;
  prevTotals: AiTotals | null;
  change: { clicks: number | null; impressions: number | null; ctr: number | null };
  daily: { date: string; clicks: number | null; impressions: number | null; overallClicks: number | null }[];
  pages: AiBreakdownRow[];
  countries: { key: string; clicks: number; impressions: number; ctr: number | null }[];
  devices: { key: string; clicks: number; impressions: number; ctr: number | null }[];
  /** Newest stored day for these sites and this type — null when nothing was synced yet. */
  lastSyncedDay: string | null;
}

const ctrOf = (c: number, i: number) => (i > 0 ? Math.round((c / i) * 10000) / 100 : null);

export async function aiReport(siteIds: string[], type: AiSearchType, w: AiWindow, prev: AiWindow | null, limits = { pages: 200 }): Promise<AiReport> {
  const base = { siteId: { in: siteIds }, searchType: type };
  const inWin = (win: AiWindow) => ({ gte: win.start, lte: win.end });
  const sumKind = async (win: AiWindow, dimension: AiRowKind) => {
    const r = await prisma.aiDailyMetric.aggregate({ where: { ...base, dimension, date: inWin(win) }, _sum: { clicks: true, impressions: true } });
    return { clicks: r._sum.clicks ?? 0, impressions: r._sum.impressions ?? 0 };
  };
  const byKey = (dimension: AiDimension) =>
    prisma.aiDailyMetric.groupBy({
      by: dimension === "page" ? ["siteId", "key"] : ["key"],
      where: { ...base, dimension, date: inWin(w) },
      _sum: { clicks: true, impressions: true },
    });

  const [aiCur, allCur, aiPrev, allPrev, dailyAi, dailyAll, pagesRaw, countriesRaw, devicesRaw, newest] = await Promise.all([
    sumKind(w, "total"),
    sumKind(w, "overall"),
    prev ? sumKind(prev, "total") : Promise.resolve(null),
    prev ? sumKind(prev, "overall") : Promise.resolve(null),
    prisma.aiDailyMetric.groupBy({ by: ["date"], where: { ...base, dimension: "total", date: inWin(w) }, _sum: { clicks: true, impressions: true } }),
    prisma.aiDailyMetric.groupBy({ by: ["date"], where: { ...base, dimension: "overall", date: inWin(w) }, _sum: { clicks: true } }),
    byKey("page"),
    byKey("country"),
    byKey("device"),
    prisma.aiDailyMetric.findFirst({ where: { ...base, dimension: "overall" }, orderBy: { date: "desc" }, select: { date: true } }),
  ]);

  const totals = totalsOf(aiCur, allCur);
  const prevBefore = prev ? beforeHistory(prev) : true;
  const prevTotals = prev && aiPrev && allPrev ? totalsOf(aiPrev, allPrev) : null;

  // Daily series over the whole window. Days before the history start, and days after the newest
  // synced one, are null (no data), not zero (no AI traffic).
  const aiBy = new Map(dailyAi.map(r => [ymd(r.date), r._sum]));
  const allBy = new Map(dailyAll.map(r => [ymd(r.date), r._sum.clicks ?? 0]));
  const lastSyncedDay = newest ? ymd(newest.date) : null;
  const daily: AiReport["daily"] = [];
  const startDay = ymd(new Date(Date.UTC(w.start.getFullYear(), w.start.getMonth(), w.start.getDate())));
  const endDay = ymd(new Date(Date.UTC(w.end.getFullYear(), w.end.getMonth(), w.end.getDate())));
  for (let t = Date.parse(startDay); t <= Date.parse(endDay); t += 86_400_000) {
    const d = new Date(t).toISOString().slice(0, 10);
    const known = d >= AI_HISTORY_START && lastSyncedDay !== null && d <= lastSyncedDay;
    const a = aiBy.get(d);
    daily.push({
      date: d,
      clicks: known ? a?.clicks ?? 0 : null,
      impressions: known ? a?.impressions ?? 0 : null,
      overallClicks: known ? allBy.get(d) ?? 0 : null,
    });
  }

  const rowsOf = <T extends { key: string; _sum: { clicks: number | null; impressions: number | null } }>(rows: T[]) =>
    rows
      .map(r => ({ ...r, clicks: r._sum.clicks ?? 0, impressions: r._sum.impressions ?? 0 }))
      .sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions);

  return {
    type,
    historyStart: AI_HISTORY_START,
    window: { start: startDay, end: endDay, beforeHistory: beforeHistory(w) },
    previous: prev ? { start: ymd(new Date(Date.UTC(prev.start.getFullYear(), prev.start.getMonth(), prev.start.getDate()))), end: ymd(new Date(Date.UTC(prev.end.getFullYear(), prev.end.getMonth(), prev.end.getDate()))), beforeHistory: prevBefore } : null,
    totals,
    prevTotals,
    change: {
      clicks: prevTotals && !prevBefore ? pctChange(totals.clicks, prevTotals.clicks) : null,
      impressions: prevTotals && !prevBefore ? pctChange(totals.impressions, prevTotals.impressions) : null,
      ctr: prevTotals && !prevBefore && totals.ctr !== null && prevTotals.ctr !== null ? Math.round((totals.ctr - prevTotals.ctr) * 100) / 100 : null,
    },
    daily,
    pages: rowsOf(pagesRaw.map(r => ({ ...r, siteId: (r as { siteId?: string }).siteId ?? "" })))
      .slice(0, limits.pages)
      .map(r => ({ siteId: r.siteId, key: r.key, clicks: r.clicks, impressions: r.impressions, ctr: ctrOf(r.clicks, r.impressions) })),
    countries: rowsOf(countriesRaw).map(r => ({ key: r.key, clicks: r.clicks, impressions: r.impressions, ctr: ctrOf(r.clicks, r.impressions) })),
    devices: rowsOf(devicesRaw).map(r => ({ key: r.key, clicks: r.clicks, impressions: r.impressions, ctr: ctrOf(r.clicks, r.impressions) })),
    lastSyncedDay,
  };
}

export interface CreatorRow { id: string; siteUrl: string; label: string; platform: string; clicks: number; impressions: number; ctr: number | null; prevClicks: number; clicksChange: number | null }

export async function creatorTotals(userId: string, type: AiSearchType, w: AiWindow, prev: AiWindow | null): Promise<CreatorRow[]> {
  const profiles = await prisma.creatorProfile.findMany({ where: { userId }, orderBy: { siteUrl: "asc" } });
  if (profiles.length === 0) return [];
  const ids = profiles.map(p => p.id);
  const grouped = (win: AiWindow) => prisma.creatorAiDaily.groupBy({
    by: ["profileId"],
    where: { profileId: { in: ids }, searchType: type, date: { gte: win.start, lte: win.end } },
    _sum: { clicks: true, impressions: true },
  });
  const [cur, prv] = await Promise.all([grouped(w), prev ? grouped(prev) : Promise.resolve([] as Awaited<ReturnType<typeof grouped>>)]);
  const curBy = new Map(cur.map(r => [r.profileId, r._sum]));
  const prevBy = new Map(prv.map(r => [r.profileId, r._sum.clicks ?? 0]));
  return profiles
    .map(p => {
      const c = curBy.get(p.id);
      const clicks = c?.clicks ?? 0, impressions = c?.impressions ?? 0, prevClicks = prevBy.get(p.id) ?? 0;
      return {
        id: p.id, siteUrl: p.siteUrl, label: creatorLabel(p.siteUrl), platform: p.platform,
        clicks, impressions, ctr: ctrOf(clicks, impressions), prevClicks,
        clicksChange: prev && !beforeHistory(prev) ? pctChange(clicks, prevClicks) : null,
      };
    })
    .sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions);
}
