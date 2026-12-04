// get_search_performance / compare_periods: windows, page folding, and the reads against the
// three stored grains. The bugs this pins, all of them shipped at some point:
//   • site totals summed every search type — Discover traffic counted as search;
//   • query rows came from DailyMetric, where a query is stored once per ranking page;
//   • a `page` argument was applied to the totals and ignored for the query rows;
//   • average position was a plain average of daily positions, not the impression-weighted one.
//
// The reads run on a scratch sqlite database through the real Prisma client, so rows are written
// exactly the way the sync writes them. ./performance imports the Prisma client at module load,
// and the client opens whatever DATABASE_URL names at that moment — so nothing from it is
// imported until the environment points at the scratch file: its import is dynamic, in `before`.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { shiftYmd } from "../periodWindow";


const SITE = "https://ex.com";

// ─── windows ───────────────────────────────────────────────────────────────────

test("a window is whole days ending two days back, where Search Console is final", async () => {
  const now = new Date("2026-12-04T15:00:00");
  const w = perf.lastDaysWindow(28, now);
  assert.deepEqual(w, { from: "2026-11-05", to: "2026-12-02", days: 28 });
  assert.deepEqual(perf.lastDaysWindow(1, now), { from: "2026-12-02", to: "2026-12-02", days: 1 });
});

test("the previous window is as long, ends the day before, and never overlaps", async () => {
  const w = perf.lastDaysWindow(28, new Date("2026-12-04T15:00:00"));
  assert.deepEqual(perf.previousDayWindow(w), { from: "2026-10-08", to: "2026-11-04", days: 28 });
});

test("days is an integer within [1, max]; junk is the default", async () => {
  assert.equal(perf.clampDays(undefined, 28, 480), 28);
  assert.equal(perf.clampDays("7", 28, 480), 7);
  assert.equal(perf.clampDays(0, 28, 480), 1);
  assert.equal(perf.clampDays(-5, 28, 480), 1);
  assert.equal(perf.clampDays(9999, 28, 480), 480);
  assert.equal(perf.clampDays("soon", 28, 480), 28);
  assert.equal(perf.clampDays(12.7, 28, 480), 12);
});

test("ymdDiff counts days between calendar dates", async () => {
  assert.equal(perf.ymdDiff("2026-11-10", "2026-11-05"), 5);
  assert.equal(perf.ymdDiff("2026-11-05", "2026-11-10"), -5);
});

// ─── metrics ───────────────────────────────────────────────────────────────────

test("position is impression-weighted and CTR comes from the sums", async () => {
  // Day rows 1 × 900 impressions at position 3 and 9 × 100 impressions at position 12: the
  // plain average of positions is 7.5, Search Console's is (900×3 + 900×12) / 1800 = 7.5 here by
  // coincidence of equal weights — so use unequal ones: 900@3 + 100@12 = 3.9.
  const m = perf.toMetrics({ clicks: 30, impressions: 1000, posw: 900 * 3 + 100 * 12 });
  assert.deepEqual(m, { clicks: 30, impressions: 1000, ctrPercent: 3, avgPosition: 3.9 });
  assert.deepEqual(perf.toMetrics({ clicks: 0, impressions: 0, posw: 0 }), { clicks: 0, impressions: 0, ctrPercent: 0, avgPosition: 0 });
});

test("foldPages merges fragment variants and the www/apex pair into one page", async () => {
  const rows = [
    { url: "https://ex.com/pricing", clicks: 5, impressions: 200, posw: 800 },
    { url: "https://ex.com/pricing#top", clicks: 1, impressions: 100, posw: 800 },
    { url: "https://www.ex.com/pricing", clicks: 2, impressions: 100, posw: 300 },
    { url: "https://ex.com/pricing-old", clicks: 9, impressions: 10, posw: 10 },
  ];
  assert.deepEqual(perf.foldPages(rows, SITE), [
    { url: "https://ex.com/pricing", clicks: 8, impressions: 400, posw: 1900 },
    { url: "https://ex.com/pricing-old", clicks: 9, impressions: 10, posw: 10 },
  ]);
  // The site's registered host is the one the pair folds toward.
  const www = perf.foldPages(rows.slice(0, 3), "https://www.ex.com");
  assert.equal(www[0].url, "https://www.ex.com/pricing");
});

test("scopeToPage keeps the exact page when there is one and the prefilter otherwise", async () => {
  const rows = [
    { url: "https://ex.com/pricing/", clicks: 1, impressions: 1, posw: 1 },
    { url: "https://www.ex.com/Pricing?utm=x", clicks: 1, impressions: 1, posw: 1 },
    { url: "https://ex.com/pricing-old", clicks: 1, impressions: 1, posw: 1 },
    { url: "https://ex.com/de/pricing", clicks: 1, impressions: 1, posw: 1 },
  ];
  assert.deepEqual(perf.scopeToPage(rows, "/pricing").map(r => r.url), ["https://ex.com/pricing/", "https://www.ex.com/Pricing?utm=x"]);
  // A fragment names no exact page: every row the substring prefilter found stays.
  assert.equal(perf.scopeToPage(rows, "pricing").length, 4);
  // The homepage is not a prefix of every page.
  assert.deepEqual(perf.scopeToPage(rows, "https://ex.com/"), []);
  assert.deepEqual(perf.scopeToPage(rows, "/nope"), []);
  // No page argument at all is not "the root page": nothing is filtered out.
  assert.equal(perf.scopeToPage(rows, ""), rows);
  assert.equal(perf.scopeToPage(rows, "  "), rows);
});

test("pageNeedle looks for the path, or the host when the page is the root", async () => {
  assert.equal(perf.pageNeedle("/pricing"), "pricing");
  assert.equal(perf.pageNeedle("https://ex.com/Pricing/?utm=x#top"), "Pricing/");
  assert.equal(perf.pageNeedle("https://www.ex.com/"), "www.ex.com");
  assert.equal(perf.pageNeedle("https://ex.com"), "ex.com");
  assert.equal(perf.pageNeedle("/"), "/");
  assert.equal(perf.pageNeedle("  pricing-old  "), "pricing-old");
});

test("toQueries rolls a page's query×page rows up to one row per query", async () => {
  const rows = [
    { url: "https://ex.com/a", query: "q1", clicks: 3, impressions: 100, posw: 500 },
    { url: "https://ex.com/a#top", query: "q1", clicks: 1, impressions: 100, posw: 300 },
    { url: "https://ex.com/a", query: "q2", clicks: 9, impressions: 10, posw: 10 },
  ];
  assert.deepEqual(perf.toQueries(rows), [
    { query: "q2", clicks: 9, impressions: 10, posw: 10 },
    { query: "q1", clicks: 4, impressions: 200, posw: 800 },
  ]);
});

test("byClicks orders by clicks, then impressions; sumOf adds the weights too", async () => {
  const rows = [
    { clicks: 1, impressions: 5, posw: 1 },
    { clicks: 2, impressions: 5, posw: 1 },
    { clicks: 1, impressions: 9, posw: 1 },
  ];
  assert.deepEqual(perf.byClicks(rows).map(r => r.impressions), [5, 9, 5]);
  assert.deepEqual(perf.sumOf(rows), { clicks: 4, impressions: 19, posw: 3 });
});

// ─── sources ───────────────────────────────────────────────────────────────────

const covered = (w: DayWindow) => ({ from: shiftYmd(w.from, -3), to: shiftYmd(w.to, 1) });

test("history covers a window only when it spans it end to end", async () => {
  const w = perf.lastDaysWindow(28, new Date("2026-12-04T15:00:00"));
  assert.equal(perf.historyCovers(covered(w), w), true);
  assert.equal(perf.historyCovers({ from: "2026-11-06", to: "2026-12-03" }, w), false, "backfill has not reached the first day");
  assert.equal(perf.historyCovers({ from: "2026-11-01", to: "2026-12-01" }, w), false, "sync has not run since the window closed");
  assert.equal(perf.historyCovers(null, w), false, "no table");
});

test("a page's queries come from the 28-day day rows, or the 90-day summary", async () => {
  const now = new Date("2026-12-04T15:00:00");
  const w28 = perf.lastDaysWindow(28, now);
  assert.equal(perf.pageQuerySource(w28, covered(w28)), "daily");
  assert.equal(perf.pageQuerySource(w28, null), "summary");
  assert.equal(perf.pageQuerySource(w28, { from: "2026-11-06", to: "2026-12-03" }), "summary");
  assert.equal(perf.pageQuerySource(perf.lastDaysWindow(29, now), covered(w28)), "summary", "longer than the day rows keep");
  assert.equal(perf.pageQuerySource(perf.lastDaysWindow(7, now), covered(w28)), "daily");
});

test("isMissingTable recognises both engines' wording and nothing else", async () => {
  assert.equal(perf.isMissingTable({ code: "P2021" }), true);
  assert.equal(perf.isMissingTable(new Error("The table `main.QueryDaily` does not exist")), true);
  assert.equal(perf.isMissingTable(new Error("no such table: QueryDaily")), true);
  assert.equal(perf.isMissingTable(new Error("Table 'opengsc.QueryDaily' doesn't exist")), true);
  assert.equal(perf.isMissingTable(new Error("database is locked")), false);
  assert.equal(perf.isMissingTable(null), false);
});

// ─── SQL ───────────────────────────────────────────────────────────────────────

test("every DailyMetric read names one grain and web search", async () => {
  assert.match(perf.siteRollupSql(), /"url" = '' AND "query" = '' AND "searchType" = 'web'/);
  assert.match(perf.pagesSql(false), /"url" <> '' AND "query" = '' AND "searchType" = 'web'/);
  assert.match(perf.pagesSql(false), /GROUP BY "url"/);
  assert.doesNotMatch(perf.pagesSql(false), /LIKE/);
  assert.match(perf.pagesSql(true), /"searchType" = 'web' AND "url" LIKE \? ESCAPE '!'/);
  // The query×page summary is web-only by construction (the sync stores it for web only).
  assert.match(perf.pageQueriesSummarySql(), /"url" <> '' AND "query" <> '' AND "url" LIKE \? ESCAPE '!'/);
  assert.match(perf.queriesSummarySql(), /"url" <> '' AND "query" <> ''/);
  // Positions are weighted by impressions where the store keeps a position per row, and read
  // from the pre-weighted column where it does not.
  assert.match(perf.siteRollupSql(), /SUM\("position" \* "impressions"\)/);
  assert.match(perf.queriesSql(), /SUM\("posWeighted"\)[\s\S]*FROM "QueryDaily"/);
  assert.match(perf.pageQueriesDailySql(), /FROM "QueryPageDaily"[\s\S]*GROUP BY "url", "query"/);
});

// ─── notes ─────────────────────────────────────────────────────────────────────

test("notes name the window they actually answer for", async () => {
  const w: DayWindow = { from: "2026-09-03", to: "2026-12-02", days: 91 };
  assert.equal(
    perf.summaryNote("the queries of \"/pricing\"", w, 120),
    'The day-by-day rows for the queries of "/pricing" do not cover the last 120 days, so the rows and totals here are the stored 90-day summary instead: 2026-09-03 to 2026-12-02.',
  );
  assert.match(perf.noPageNote("/nope", w), /No page matching "\/nope" has stored metrics from 2026-09-03 to 2026-12-02/);
  assert.match(perf.noQueryRowsNote(), /No query rows are stored for this site yet/);
  assert.deepEqual(perf.storedFromNote(null, w), []);
  assert.deepEqual(perf.storedFromNote("2026-09-01", w), []);
  assert.deepEqual(perf.storedFromNote("2026-09-05", w), ["Metrics for this site are stored from 2026-09-05 on, so the window is missing its first 2 days and reads low."]);
  assert.deepEqual(perf.storedFromNote("2026-09-04", w, "previous period"), ["Metrics for this site are stored from 2026-09-04 on, so the previous period is missing its first 1 day and reads low."]);
});

// ─── reads on a scratch database ───────────────────────────────────────────────

const dir = mkdtempSync(join(tmpdir(), "opengsc-performance-"));
type Db = Awaited<typeof import("../prisma")>["prisma"];
let prisma: Db;
let perf: typeof import("./performance");
type DayWindow = import("./performance").DayWindow;

// The window under test is fixed against a clock of 2026-12-04, so every date below is a
// literal: the 28 days 2026-11-05 … 2026-12-02.
const NOW = new Date("2026-12-04T15:00:00");
const W: DayWindow = { from: "2026-11-05", to: "2026-12-02", days: 28 };
const PREV: DayWindow = { from: "2026-10-08", to: "2026-11-04", days: 28 };
const SITE_ID = "site-1";
const day = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`);

before(async () => {
  process.env.DATABASE_URL = `file:${join(dir, "scratch.db")}`;
  ({ prisma } = await import("../prisma"));
  perf = await import("./performance");

  await prisma.$executeRawUnsafe(`CREATE TABLE Site (id TEXT PRIMARY KEY, userId TEXT, url TEXT, siteId TEXT, queryHistoryFrom DATETIME)`);
  await prisma.$executeRawUnsafe(`CREATE TABLE DailyMetric (id TEXT PRIMARY KEY, siteId TEXT, date DATETIME NOT NULL, url TEXT NOT NULL, query TEXT NOT NULL, searchType TEXT NOT NULL DEFAULT 'web', clicks INTEGER NOT NULL, impressions INTEGER NOT NULL, ctr DOUBLE NOT NULL, position DOUBLE NOT NULL)`);
  await prisma.$executeRawUnsafe(`CREATE TABLE QueryDaily (id TEXT PRIMARY KEY, siteId TEXT, date DATETIME NOT NULL, query TEXT NOT NULL, clicks INTEGER NOT NULL, impressions INTEGER NOT NULL, posWeighted DOUBLE NOT NULL)`);
  await prisma.$executeRawUnsafe(`CREATE TABLE QueryPageDaily (id TEXT PRIMARY KEY, siteId TEXT, date DATETIME NOT NULL, query TEXT NOT NULL, url TEXT NOT NULL, clicks INTEGER NOT NULL, impressions INTEGER NOT NULL, position DOUBLE NOT NULL)`);

  await prisma.$executeRawUnsafe(`INSERT INTO Site (id, userId, url, siteId, queryHistoryFrom) VALUES (?, ?, ?, ?, ?)`, SITE_ID, "u1", SITE, "sc-domain:ex.com", day("2026-06-01"));

  // ── DailyMetric ──
  const metric = (date: string, url: string, query: string, clicks: number, impressions: number, position: number, searchType = "web") => ({
    siteId: SITE_ID, date: day(date), url, query, searchType, clicks, impressions, ctr: impressions ? clicks / impressions : 0, position,
  });
  const days = Array.from({ length: 28 }, (_, i) => shiftYmd(W.from, i));
  const dm = [
    // The rollup: web 10/1000 per day at position 20 …
    ...days.map(d => metric(d, "", "", 10, 1000, 20)),
    // … with a Discover row beside each one that must never be counted as search …
    ...days.map(d => metric(d, "", "", 500, 50_000, 1, "discover")),
    // … and web rows just outside the window on both sides.
    metric(shiftYmd(W.from, -1), "", "", 999, 999_000, 1),
    metric(shiftYmd(W.to, 1), "", "", 999, 999_000, 1),
    // The previous window's rollup, for compare_periods.
    ...Array.from({ length: 28 }, (_, i) => shiftYmd(PREV.from, i)).map(d => metric(d, "", "", 8, 800, 25)),
    // Per-page day rows: /pricing and its fragment and www twin are one page.
    ...days.flatMap(d => [
      metric(d, "https://ex.com/pricing", "", 5, 200, 4),
      metric(d, "https://ex.com/pricing#top", "", 1, 100, 8),
      metric(d, "https://www.ex.com/pricing", "", 2, 100, 3),
      metric(d, "https://ex.com/pricing-old", "", 7, 70, 12),
      metric(d, "https://ex.com/", "", 4, 400, 9),
      metric(d, "https://ex.com/100%-discount", "", 3, 30, 2),
      metric(d, "https://ex.com/100x-discount", "", 13, 130, 2),
    ]),
    // The query×page summary: one 90-day total per pair, stamped with its sync day.
    metric("2026-12-03", "https://ex.com/pricing", "pricing software", 60, 1200, 4),
    metric("2026-12-03", "https://ex.com/pricing#top", "pricing software", 6, 300, 8),
    metric("2026-12-03", "https://ex.com/pricing", "cheap plan", 20, 400, 6),
    metric("2026-12-03", "https://ex.com/pricing-old", "pricing software", 70, 700, 2),
  ];
  for (let i = 0; i < dm.length; i += 200) await prisma.dailyMetric.createMany({ data: dm.slice(i, i + 200) });

  // ── QueryDaily: the per-day query history ──
  // q-shared is stored once per day here; in the query×page summary it appears under two
  // pages, which is exactly the double count the old tool produced.
  const qd = days.flatMap(d => [
    { siteId: SITE_ID, date: day(d), query: "pricing software", clicks: 3, impressions: 300, posWeighted: 300 * 5 },
    { siteId: SITE_ID, date: day(d), query: "q-shared", clicks: 2, impressions: 200, posWeighted: 200 * 8 },
    { siteId: SITE_ID, date: day(d), query: "long tail", clicks: 0, impressions: 100, posWeighted: 100 * 30 },
  ]);
  for (let i = 0; i < qd.length; i += 200) await prisma.queryDaily.createMany({ data: qd });

  // ── QueryPageDaily: query×page per day, the last 28 days up to the sync day ──
  const qpd = Array.from({ length: 28 }, (_, i) => shiftYmd("2026-11-07", i)).flatMap(d => [
    { siteId: SITE_ID, date: day(d), query: "pricing software", url: "https://ex.com/pricing", clicks: 1, impressions: 100, position: 4 },
    { siteId: SITE_ID, date: day(d), query: "cheap plan", url: "https://ex.com/pricing#top", clicks: 2, impressions: 50, position: 6 },
    { siteId: SITE_ID, date: day(d), query: "pricing software", url: "https://ex.com/pricing-old", clicks: 9, impressions: 90, position: 2 },
  ]);
  for (let i = 0; i < qpd.length; i += 200) await prisma.queryPageDaily.createMany({ data: qpd });
});

after(async () => {
  await prisma?.$disconnect();
});

test("site totals are web search over the window alone — no Discover, no neighbouring days", async () => {
  assert.deepEqual(await perf.readRollup(SITE_ID, W), { clicks: 280, impressions: 28_000, posw: 28_000 * 20 });
  // The previous window ends the day before this one — where the "just outside" row sits.
  assert.deepEqual(await perf.readRollup(SITE_ID, PREV), { clicks: 28 * 8 + 999, impressions: 28 * 800 + 999_000, posw: 28 * 800 * 25 + 999_000 });
});

test("pages are read per stored URL and fold into whole pages", async () => {
  const pages = perf.byClicks(perf.foldPages(await perf.readPages(SITE_ID, W), SITE));
  assert.deepEqual(pages, [
    { url: "https://ex.com/100x-discount", clicks: 28 * 13, impressions: 28 * 130, posw: 28 * 130 * 2 },
    { url: "https://ex.com/pricing", clicks: 28 * 8, impressions: 28 * 400, posw: 28 * (200 * 4 + 100 * 8 + 100 * 3) },
    { url: "https://ex.com/pricing-old", clicks: 28 * 7, impressions: 28 * 70, posw: 28 * 70 * 12 },
    { url: "https://ex.com/", clicks: 28 * 4, impressions: 28 * 400, posw: 28 * 400 * 9 },
    { url: "https://ex.com/100%-discount", clicks: 28 * 3, impressions: 28 * 30, posw: 28 * 30 * 2 },
  ]);
  const pricing = pages.find(p => p.url === "https://ex.com/pricing")!;
  // (200×4 + 100×8 + 100×3) / 400 = 4.75 → 4.8; a plain average of the three positions is 5.
  assert.deepEqual(perf.toMetrics(pricing), { clicks: 224, impressions: 11_200, ctrPercent: 2, avgPosition: 4.8 });
});

test("a page argument prefilters by substring, then keeps the page itself", async () => {
  const pre = await perf.readPages(SITE_ID, W, "/pricing");
  assert.equal(pre.length, 4, "pricing, its fragment, its www twin and pricing-old");
  const exact = perf.scopeToPage(pre, "/pricing");
  assert.equal(exact.length, 3, "pricing-old is a different page");
  assert.deepEqual(perf.sumOf(perf.foldPages(exact, SITE)), { clicks: 224, impressions: 11_200, posw: 1900 * 28 });
  // The fragment form keeps every page the substring found.
  assert.equal(perf.scopeToPage(pre, "pricing").length, 4);
  // The root page is matched by its host, and is not a prefix of the whole site.
  const root = perf.scopeToPage(await perf.readPages(SITE_ID, W, "https://ex.com/"), "https://ex.com/");
  assert.deepEqual(root.map(r => r.url), ["https://ex.com/"]);
  assert.deepEqual(await perf.readPages(SITE_ID, W, "/nothing-like-this"), []);
});

test("LIKE wildcards in a page filter are literal", async () => {
  // An unescaped "%" would have matched 100x-discount as well.
  const rows = await perf.readPages(SITE_ID, W, "/100%-discount");
  assert.deepEqual(rows.map(r => r.url), ["https://ex.com/100%-discount"]);
});

test("queries come from the per-day history, once per query", async () => {
  assert.equal(await perf.queryHistoryCovers(SITE_ID, day("2026-06-01"), W), true);
  assert.deepEqual(await perf.readQueries(SITE_ID, W), [
    { query: "pricing software", clicks: 84, impressions: 8400, posw: 8400 * 5 },
    { query: "q-shared", clicks: 56, impressions: 5600, posw: 5600 * 8 },
    { query: "long tail", clicks: 0, impressions: 2800, posw: 2800 * 30 },
  ]);
});

test("query history that does not cover the window is not read as if it did", async () => {
  // Backfill has not reached the window's first day.
  assert.equal(await perf.queryHistoryCovers(SITE_ID, day(W.from.replace(/..$/, "07")), W), false);
  // The cursor sits before the window: covered.
  assert.equal(await perf.queryHistoryCovers(SITE_ID, day(shiftYmd(W.from, -1)), W), true);
});

test("a page's queries: day rows when they span the window, the 90-day summary otherwise", async () => {
  const bounds = await perf.pageQueryHistoryBounds(SITE_ID);
  assert.deepEqual(bounds, { from: "2026-11-07", to: "2026-12-04" });
  // 28 days ending two days back start on 11-05, one day before the day rows: the summary.
  assert.equal(perf.pageQuerySource(W, bounds), "summary");
  const w7 = perf.lastDaysWindow(7, NOW);
  assert.equal(perf.pageQuerySource(w7, bounds), "daily");
  assert.deepEqual(await perf.readPageQueriesDaily(SITE_ID, w7, "/pricing"), [
    // 7 × (1/100 @4 + 2/50 @6): the fragment row is the same page.
    { query: "cheap plan", clicks: 14, impressions: 350, posw: 7 * 50 * 6 },
    { query: "pricing software", clicks: 7, impressions: 700, posw: 700 * 4 },
  ]);
  // … while the page's sibling keeps its own queries.
  assert.deepEqual((await perf.readPageQueriesDaily(SITE_ID, w7, "/pricing-old")).map(r => r.query), ["pricing software"]);

  const summary = await perf.readSummaryQueries(SITE_ID, "/pricing");
  assert.deepEqual(summary?.window, { from: "2026-09-04", to: "2026-12-03", days: 91 });
  assert.deepEqual(summary?.rows, [
    // pricing + its fragment share one query: 60/1200 + 6/300.
    { query: "pricing software", clicks: 66, impressions: 1500, posw: 1200 * 4 + 300 * 8 },
    { query: "cheap plan", clicks: 20, impressions: 400, posw: 400 * 6 },
  ]);
});

test("the site-wide query summary rolls every page's queries up", async () => {
  const summary = await perf.readSummaryQueries(SITE_ID);
  assert.deepEqual(summary?.rows, [
    { query: "pricing software", clicks: 136, impressions: 2200, posw: 1200 * 4 + 300 * 8 + 700 * 2 },
    { query: "cheap plan", clicks: 20, impressions: 400, posw: 400 * 6 },
  ]);
});

test("a missing table reads as unavailable, not as an error", async () => {
  await prisma.$executeRawUnsafe(`ALTER TABLE QueryDaily RENAME TO QueryDailyAway`);
  await prisma.$executeRawUnsafe(`ALTER TABLE QueryPageDaily RENAME TO QueryPageDailyAway`);
  try {
    assert.equal(await perf.queryHistoryCovers(SITE_ID, day("2026-06-01"), W), false);
    assert.equal(await perf.pageQueryHistoryBounds(SITE_ID), null);
    assert.equal(perf.pageQuerySource(W, null), "summary");
    // The summary lives in DailyMetric and still answers.
    assert.equal((await perf.readSummaryQueries(SITE_ID))?.rows.length, 2);
    // The bare read has no guard of its own — queryHistoryCovers is the gate.
    await assert.rejects(perf.readQueries(SITE_ID, W), /no such table: QueryDaily/);
  } finally {
    await prisma.$executeRawUnsafe(`ALTER TABLE QueryDailyAway RENAME TO QueryDaily`);
    await prisma.$executeRawUnsafe(`ALTER TABLE QueryPageDailyAway RENAME TO QueryPageDaily`);
  }
  assert.equal(await perf.queryHistoryCovers(SITE_ID, day("2026-06-01"), W), true);
});

test("firstStoredDay is the first day the site has any metrics for", async () => {
  assert.equal(await perf.firstStoredDay(SITE_ID), PREV.from);
});
