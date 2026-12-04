// The stored-row reads behind two MCP tools: get_search_performance and compare_periods.
//
// The sync keeps several grains of Search Console data, and each answer must be built from the
// right one — mixing them is how the tools used to double-count:
//
//   DailyMetric, url='' query=''            one rollup row per day AND search type (web,
//                                            discover, news, image, video) — "web" only, or
//                                            Discover traffic is counted as search
//   DailyMetric, query=''                   per-page day rows (about 120 days, web only)
//   DailyMetric, url<>'' query<>''          query×page, ONE 90-day summary per pair, stamped
//                                            with the sync day — no day-by-day history in it
//   QueryDaily                              per-query day rows, the site's keyword history
//   QueryPageDaily                          query×page day rows, the last 28 days
//
// Windows are whole calendar days ending two days back, where Search Console's numbers are
// final — the same convention as the dashboard (periodWindow.resolveWindow). A window that
// ends today would put a half-empty day into every total, and into compare_periods it would
// put two of them into the current period and none into the previous one.
//
// A period is answered from day rows only when they cover it end to end; a missing day would
// read as a drop. Where they do not (a long window for one page, an instance whose query
// history is still backfilling), the answer is the stored 90-day summary and the returned
// window says so — never a partial period presented as the one that was asked for.

import { rawQuery } from "@/lib/db/raw";
import { normalizePageUrl } from "@/lib/url-normalize";
import { localYmd, shiftYmd, utcDay } from "@/lib/periodWindow";
import { pathOf, urlMatches } from "@/lib/mcp/urlMatch";
import { QUERY_PAGE_DAILY_DAYS, QUERY_PAGE_DAYS } from "@/lib/gsc/reportData";

/** Search Console's numbers are final two days late; every window ends there. */
export const FINAL_LAG_DAYS = 2;

export interface DayWindow {
  /** "YYYY-MM-DD", inclusive on both ends. */
  from: string;
  to: string;
  days: number;
}

/** The last `days` calendar days that end {@link FINAL_LAG_DAYS} back from `now`. */
export function lastDaysWindow(days: number, now = new Date()): DayWindow {
  const to = shiftYmd(localYmd(now), -FINAL_LAG_DAYS);
  return { from: shiftYmd(to, -(days - 1)), to, days };
}

/** The equally long window that ends the day before `w` begins — no overlap, no gap. */
export function previousDayWindow(w: DayWindow): DayWindow {
  return { from: shiftYmd(w.from, -w.days), to: shiftYmd(w.from, -1), days: w.days };
}

/** `days` as an integer within [1, max]; anything unusable is the default. */
export function clampDays(v: unknown, def: number, max: number): number {
  const n = parseInt(String(v ?? def), 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(1, n)) : def;
}

export interface MetricSum {
  clicks: number;
  impressions: number;
  /** Σ position × impressions over the rows — the only average position Search Console shows. */
  posw: number;
}

export interface PageSum extends MetricSum {
  url: string;
}

export interface QuerySum extends MetricSum {
  query: string;
}

// A raw DateTime comes back as whatever the column holds: milliseconds on SQLite, a Date or a
// string elsewhere. The calendar day is what matters, so it is read out through the dialect's
// own day expression rather than guessed from the value's type.
const toYmd = (v: unknown) =>
  v instanceof Date ? v.toISOString().slice(0, 10) : typeof v === "number" ? new Date(v).toISOString().slice(0, 10) : String(v).slice(0, 10);

const pos = (s: MetricSum) => (s.impressions ? s.posw / s.impressions : 0);

export const ctrPercent = (s: MetricSum) => (s.impressions ? Math.round((s.clicks / s.impressions) * 1000) / 10 : 0);
export const avgPosition = (s: MetricSum) => Math.round(pos(s) * 10) / 10;

/** Clicks, impressions, CTR and position in the shape both tools return for a row or a total. */
export const toMetrics = (s: MetricSum) => ({
  clicks: s.clicks,
  impressions: s.impressions,
  ctrPercent: ctrPercent(s),
  avgPosition: avgPosition(s),
});

// ─── SQL ────────────────────────────────────────────────────────────────────────

// The rollup exists once per search type; without the type filter every site total summed all
// five and counted Discover traffic as search. Page rows are synced for web only, so the same
// guard on them costs nothing and keeps the three predicates alike.
const WEB_ROLLUP = `"url" = '' AND "query" = '' AND "searchType" = 'web'`;
const WEB_PAGES = `"url" <> '' AND "query" = '' AND "searchType" = 'web'`;
const QUERY_PAGE_SUMMARY = `"url" <> '' AND "query" <> ''`;

const num = (v: unknown) => Number(v ?? 0);
const dayParams = (w: DayWindow) => [utcDay(w.from), utcDay(shiftYmd(w.to, 1))] as const;

/** A LIKE pattern that contains `text` literally — "!" escapes itself, "%" and "_". */
const likeContains = (text: string) => `%${text.replace(/[!%_]/g, (c) => `!${c}`)}%`;

/**
 * The needle a page filter narrows a stored-URL scan to. A path is looked for as itself, so
 * "/pricing" also finds "https://www.host.com/pricing/"; the root has no path to look for and
 * uses the host. Only a prefilter — which rows really are the page is decided by
 * {@link scopeToPage} after the read.
 */
export function pageNeedle(wanted: string): string {
  const w = wanted.trim();
  const path = pathOf(w).split(/[?#]/)[0].replace(/^\/+/, "");
  if (path) return path;
  const host = w.match(/^https?:\/\/([^/?#]+)/i)?.[1];
  return host ?? w;
}

export const siteRollupSql = () =>
  `SELECT COALESCE(SUM("clicks"), 0) AS clicks, COALESCE(SUM("impressions"), 0) AS impressions,
          COALESCE(SUM("position" * "impressions"), 0) AS posw
   FROM "DailyMetric"
   WHERE "siteId" = ? AND "date" >= ? AND "date" < ? AND ${WEB_ROLLUP}`;

export const pagesSql = (scoped: boolean) =>
  `SELECT "url" AS url, SUM("clicks") AS clicks, SUM("impressions") AS impressions,
          SUM("position" * "impressions") AS posw
   FROM "DailyMetric"
   WHERE "siteId" = ? AND "date" >= ? AND "date" < ? AND ${WEB_PAGES}${scoped ? ` AND "url" LIKE ? ESCAPE '!'` : ""}
   GROUP BY "url"`;

export const queriesSql = () =>
  `SELECT "query" AS query, SUM("clicks") AS clicks, SUM("impressions") AS impressions,
          SUM("posWeighted") AS posw
   FROM "QueryDaily"
   WHERE "siteId" = ? AND "date" >= ? AND "date" < ?
   GROUP BY "query"`;

export const pageQueriesDailySql = () =>
  `SELECT "url" AS url, "query" AS query, SUM("clicks") AS clicks, SUM("impressions") AS impressions,
          SUM("position" * "impressions") AS posw
   FROM "QueryPageDaily"
   WHERE "siteId" = ? AND "date" >= ? AND "date" < ? AND "url" LIKE ? ESCAPE '!'
   GROUP BY "url", "query"`;

export const pageQueriesSummarySql = () =>
  `SELECT "url" AS url, "query" AS query, SUM("clicks") AS clicks, SUM("impressions") AS impressions,
          SUM("position" * "impressions") AS posw
   FROM "DailyMetric"
   WHERE "siteId" = ? AND "date" = ? AND ${QUERY_PAGE_SUMMARY} AND "url" LIKE ? ESCAPE '!'
   GROUP BY "url", "query"`;

export const queriesSummarySql = () =>
  `SELECT "query" AS query, SUM("clicks") AS clicks, SUM("impressions") AS impressions,
          SUM("position" * "impressions") AS posw
   FROM "DailyMetric"
   WHERE "siteId" = ? AND "date" = ? AND ${QUERY_PAGE_SUMMARY}
   GROUP BY "query"`;

// ─── folding ────────────────────────────────────────────────────────────────────

type RawSum = { clicks: unknown; impressions: unknown; posw: unknown };

/**
 * Fragment variants of one page (#toc-N, …) and its www/apex labels are separate rows in the
 * store; they are one page to the reader, so they are folded before anything is reported.
 */
export function foldPages(rows: PageSum[], siteUrl: string): PageSum[] {
  const m = new Map<string, PageSum>();
  for (const r of rows) {
    const url = normalizePageUrl(r.url, siteUrl);
    const e = m.get(url) ?? { url, clicks: 0, impressions: 0, posw: 0 };
    e.clicks += r.clicks;
    e.impressions += r.impressions;
    e.posw += r.posw;
    m.set(url, e);
  }
  return [...m.values()];
}

export const byClicks = <T extends MetricSum>(rows: T[]) =>
  rows.sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions);

/**
 * Whether a `page` argument names a page (a full URL, or a path starting with "/") or is a
 * bare fragment ("pricing") that may sit anywhere in a URL.
 */
const namesAPage = (wanted: string) => /^https?:\/\//i.test(wanted) || wanted.startsWith("/");

/**
 * Keeps the rows that ARE the page the caller named. A full URL or a path matches exactly
 * (query string, trailing slash, case and www ignored), and a page that is not there matches
 * nothing — a miss must not hand back whatever the substring prefilter found, or a mistyped
 * URL would answer with the whole site. A bare fragment names no page of its own: there the
 * prefiltered rows are what was asked for, so they all stay.
 */
export function scopeToPage<T extends { url: string }>(rows: T[], wanted: string): T[] {
  if (!wanted.trim()) return rows; // no page argument — every row is wanted
  const exact = rows.filter((r) => urlMatches(r.url, wanted));
  if (exact.length) return exact;
  return namesAPage(wanted.trim()) ? [] : rows;
}

/** Page×query rows (already one page's) rolled up to one row per query. */
export function toQueries(rows: (MetricSum & { query: string })[]): QuerySum[] {
  const m = new Map<string, QuerySum>();
  for (const r of rows) {
    const e = m.get(r.query) ?? { query: r.query, clicks: 0, impressions: 0, posw: 0 };
    e.clicks += r.clicks;
    e.impressions += r.impressions;
    e.posw += r.posw;
    m.set(r.query, e);
  }
  return byClicks([...m.values()]);
}

export const sumOf = (rows: MetricSum[]): MetricSum =>
  rows.reduce((a, r) => ({ clicks: a.clicks + r.clicks, impressions: a.impressions + r.impressions, posw: a.posw + r.posw }), { clicks: 0, impressions: 0, posw: 0 });

/** True when the failure is "that table does not exist" — an instance with `prisma db push` pending. */
export function isMissingTable(err: unknown): boolean {
  const v = err as { code?: unknown; message?: unknown } | null;
  return v?.code === "P2021" || /no such table|doesn't exist|does not exist/i.test(String(v?.message ?? ""));
}

// ─── reads ──────────────────────────────────────────────────────────────────────

/** Web-search totals of the whole site (or property) over the window. */
export async function readRollup(siteId: string, w: DayWindow): Promise<MetricSum> {
  const [r] = await rawQuery<RawSum[]>(siteRollupSql(), siteId, ...dayParams(w));
  return { clicks: num(r?.clicks), impressions: num(r?.impressions), posw: num(r?.posw) };
}

/** One row per stored page URL. `wanted` narrows the scan to a substring prefilter of that page. */
export async function readPages(siteId: string, w: DayWindow, wanted?: string): Promise<PageSum[]> {
  const sql = pagesSql(Boolean(wanted));
  const params = wanted ? [siteId, ...dayParams(w), likeContains(pageNeedle(wanted))] : [siteId, ...dayParams(w)];
  const rows = await rawQuery<(RawSum & { url: string })[]>(sql, ...params);
  return rows.map((r) => ({ url: r.url, clicks: num(r.clicks), impressions: num(r.impressions), posw: num(r.posw) }));
}

/**
 * Whether the per-day query history can answer for the whole window. `historyFrom` is the
 * site's backfill cursor (Site.queryHistoryFrom): the first day the history is complete from;
 * the last is its newest synced day, which must reach the window's end.
 *
 * False when the table does not exist yet (`prisma db push` pending), the backfill has not
 * reached the window's first day, or the sync has not run since the window closed.
 */
export async function queryHistoryCovers(siteId: string, historyFrom: Date | null, w: DayWindow): Promise<boolean> {
  try {
    if (!historyFrom || toYmd(historyFrom) > w.from) return false;
    const [hi] = await rawQuery<{ hi: unknown }[]>(`SELECT MAX("date") AS hi FROM "QueryDaily" WHERE "siteId" = ?`, siteId);
    return Boolean(hi?.hi) && toYmd(hi.hi) >= w.to;
  } catch (err) {
    if (isMissingTable(err)) return false;
    throw err;
  }
}

/** One row per query over the window, from the per-day query history — call it for a window {@link queryHistoryCovers} accepted. */
export async function readQueries(siteId: string, w: DayWindow): Promise<QuerySum[]> {
  const rows = await rawQuery<(RawSum & { query: string })[]>(queriesSql(), siteId, ...dayParams(w));
  return byClicks(rows.map((r) => ({ query: r.query, clicks: num(r.clicks), impressions: num(r.impressions), posw: num(r.posw) })));
}

/**
 * Where a page's queries come from for a window: the 28-day query×page day rows when they
 * span it, the 90-day summary when they do not.
 */
export function pageQuerySource(w: DayWindow, history: { from: string; to: string } | null): "daily" | "summary" {
  return w.days <= QUERY_PAGE_DAILY_DAYS && historyCovers(history, w) ? "daily" : "summary";
}

/**
 * The days the per-day query×page history spans for a site, or null when the table is absent
 * or empty. The sync replaces it wholesale, so its first and last day bound what it can answer.
 */
export async function pageQueryHistoryBounds(siteId: string): Promise<{ from: string; to: string } | null> {
  try {
    const [r] = await rawQuery<{ lo: unknown; hi: unknown }[]>(
      `SELECT MIN("date") AS lo, MAX("date") AS hi FROM "QueryPageDaily" WHERE "siteId" = ?`, siteId,
    );
    if (!r?.lo || !r?.hi) return null;
    return { from: toYmd(r.lo), to: toYmd(r.hi) };
  } catch (err) {
    if (isMissingTable(err)) return null;
    throw err;
  }
}

/** Whether stored day rows spanning [history.from, history.to] cover a window end to end. */
export const historyCovers = (history: { from: string; to: string } | null, w: DayWindow) =>
  Boolean(history) && history!.from <= w.from && history!.to >= w.to;

/** One row per query for one page over the window, from the 28-day query×page day rows. */
export async function readPageQueriesDaily(siteId: string, w: DayWindow, wanted: string): Promise<QuerySum[]> {
  const rows = await rawQuery<(RawSum & { url: string; query: string })[]>(
    pageQueriesDailySql(), siteId, ...dayParams(w), likeContains(pageNeedle(wanted)),
  );
  return toQueries(scopeToPage(rows.map((r) => ({ url: r.url, query: r.query, clicks: num(r.clicks), impressions: num(r.impressions), posw: num(r.posw) })), wanted));
}

/**
 * The 90-day query×page summary — one row per query, for one page (`wanted`) or for the whole
 * site — with the window it was computed over. Null when the site has no summary rows: the
 * sync writes them only for properties that have query×page data at all.
 *
 * The summary has no day-by-day history in it, so it answers for exactly its own window:
 * the 91 days that end on the day of the last sync that wrote it.
 */
export async function readSummaryQueries(siteId: string, wanted?: string): Promise<{ window: DayWindow; rows: QuerySum[] } | null> {
  try {
    const [stamp] = await rawQuery<{ day: unknown }[]>(
      `SELECT MAX("date") AS day FROM "DailyMetric" WHERE "siteId" = ? AND ${QUERY_PAGE_SUMMARY}`, siteId,
    );
    if (!stamp?.day) return null;
    const to = toYmd(stamp.day);
    const window: DayWindow = { from: shiftYmd(to, -QUERY_PAGE_DAYS), to, days: QUERY_PAGE_DAYS + 1 };
    const pair = { url: "", query: "", clicks: 0, impressions: 0, posw: 0 };
    const rows = wanted
      ? (await rawQuery<(RawSum & { url: string; query: string })[]>(pageQueriesSummarySql(), siteId, utcDay(to), likeContains(pageNeedle(wanted))))
          .map((r) => ({ ...pair, url: r.url, query: r.query, clicks: num(r.clicks), impressions: num(r.impressions), posw: num(r.posw) }))
      : (await rawQuery<(RawSum & { query: string })[]>(queriesSummarySql(), siteId, utcDay(to)))
          .map((r) => ({ ...pair, query: r.query, clicks: num(r.clicks), impressions: num(r.impressions), posw: num(r.posw) }));
    return { window, rows: byClicks(wanted ? toQueries(scopeToPage(rows, wanted)) : toQueries(rows)) };
  } catch (err) {
    if (isMissingTable(err)) return null;
    throw err;
  }
}

/** The first day the stored day rows of a site begin on — what a long window can reach back to. */
export async function firstStoredDay(siteId: string): Promise<string | null> {
  const [r] = await rawQuery<{ lo: unknown }[]>(`SELECT MIN("date") AS lo FROM "DailyMetric" WHERE "siteId" = ?`, siteId);
  return r?.lo ? toYmd(r.lo) : null;
}

// ─── notes ─────────────────────────────────────────────────────────────────────

/** Days between two "YYYY-MM-DD" dates, first minus second. */
export const ymdDiff = (a: string, b: string) => Math.round((utcDay(a).getTime() - utcDay(b).getTime()) / 86_400_000);

/** The answer is the 90-day summary because the day rows for `subject` cannot cover the window asked for. */
export const summaryNote = (subject: string, w: DayWindow, askedDays: number) =>
  `The day-by-day rows for ${subject} do not cover the last ${askedDays} days, so the rows and totals here are the stored 90-day summary instead: ${w.from} to ${w.to}.`;

/** A `page` argument that matched no stored page in the window. */
export const noPageNote = (wanted: string, w: DayWindow) =>
  `No page matching "${wanted}" has stored metrics from ${w.from} to ${w.to}. Check the exact URL with dimension=page, or sync the site.`;

/** Neither the per-day query history nor the query×page summary has anything for the site. */
export const noQueryRowsNote = () =>
  "No query rows are stored for this site yet: it has no per-day query history and no query summary. Run a sync, or ask with dimension=page.";

/**
 * A window reaching back before the site's first stored day counts only the part that exists.
 * Which period that is (`subject`) decides how the shortfall reads.
 */
export function storedFromNote(first: string | null, w: DayWindow, subject = "window"): string[] {
  if (!first || first <= w.from) return [];
  const n = ymdDiff(first, w.from);
  return [`Metrics for this site are stored from ${first} on, so the ${subject} is missing its first ${n} day${n === 1 ? "" : "s"} and reads low.`];
}
