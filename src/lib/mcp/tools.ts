// MCP tool registry — the data surface exposed to AI agents via /api/mcp.
//
// Three groups make up the registry, split by file for readability but flattened into a
// single MCP_TOOLS array at the bottom of this file:
//
//   • this file      — the GSC core (performance, striking distance, cannibalization, …)
//   • toolsData.ts   — every other read surface (decay, CTR, GEO, indexer, digests, …)
//   • toolsOptimize  — the page-optimization contour
//
// Cost model, and it is the thing to keep straight when adding a tool. Almost everything
// is a plain Prisma read over data the app has already synced, scoped to the token's
// user: free and instant. A few tools reach further and each says so in its description
// and carries a `cost` field:
//
//   quota — query_gsc_live, inspect_url, get_analytics call Google on the user's own
//           OAuth. Free, but they consume Google's per-day quota.
//   net   — fetch_page_content, get_optimization_brief fetch a third-party page.
//   paid  — start_rewrite_job, start_generation_job spend the user's own AI credits.
//           Both are asynchronous: they return a job id, never the finished text.
//
// The paid group is new, and it is the one exception to what this file used to promise.
// It exists because the web UI can do things an agent cannot reproduce (the outline
// pipeline's fact grounding, Casino RAG, the user's editorial policy), and refusing to
// expose them made the MCP a strictly worse OpenGSC. The exposure is deliberately
// awkward: paid tools refuse to run without `confirm: true`, and their descriptions
// point at the free path first. See toolsOptimize.ts for the reasoning in full.

import { prisma } from "@/lib/prisma";
import { google } from "googleapis";
// Same version the UI shows in Settings → System, rather than a second copy that has to be
// remembered on release day — it was already a release behind (1.1.0 against 1.2.0) by the time
// anyone noticed. Imported rather than read at runtime: the bundler inlines the string, so the
// route gains no filesystem access and nothing to trace.
import pkg from "../../../package.json";
import { getUserGoogleAccounts, makeOAuth2, queryGscWithStatus, isoDaysAgo } from "@/lib/gscQuery";
import { GENERATIVE_AI_SCOPE, explicitRange, liveScope } from "./liveQuery";
import {
  type McpTool, type ToolCost,
  lim, pct, r1, resolveSite, resolveSites, siteArg, siteOrAllArg,
} from "./shared";
import { DATA_TOOLS, dataModuleCounts } from "./toolsData";
import { checkSqlitePlan, screenSqlText, stripSecretKeys } from "./sqlGuard";
import { OPTIMIZE_TOOLS } from "./toolsOptimize";
import { METRICS_TOOLS } from "./toolsMetrics";
import { DEMAND_TOOLS } from "./toolsDemand";
import { OUTREACH_TOOLS } from "./toolsOutreach";
import { SOURCE_AUDIT_TOOLS } from "./toolsSourceAudit";
import { DROPS_TOOLS } from "./toolsDrops";
import { PBN_TOOLS } from "./toolsPbn";
import { SERPMON_TOOLS } from "./toolsSerpMon";
import { SERP_CAPTURE_TOOLS } from "./toolsSerpCaptures"; // wave-ext E5 (E0 registers)
// Wave-oct contour arrays (CONTRACT.md §5) — empty stubs until their tasks land:
// toolsMeta (T1), toolsUptime (T2), toolsIndex (T4), toolsMentions (T6), toolsVisibility (T7).
import { META_TOOLS } from "./toolsMeta";
import { UPTIME_TOOLS } from "./toolsUptime";
import { CHAINS_TOOLS } from "./toolsChains";
import { LOGS_TOOLS } from "./toolsLogs";
import { INDEX_TOOLS } from "./toolsIndex";
import { MENTIONS_TOOLS } from "./toolsMentions";
import { VISIBILITY_TOOLS } from "./toolsVisibility";
// Wave-nov contour arrays (CONTRACT.md §3) — empty stubs until their tasks land:
// toolsFootprint (N1), toolsBacklinkTox (N2), toolsLocal (N4), toolsTrends (N5),
// toolsPlagiarism (N6), toolsReports (N8), toolsLeads (N9).
import { FOOTPRINT_TOOLS } from "./toolsFootprint";
import { BACKLINK_TOX_TOOLS } from "./toolsBacklinkTox";
import { LOCAL_TOOLS } from "./toolsLocal";
import { TRENDS_TOOLS } from "./toolsTrends";
import { PLAGIARISM_TOOLS } from "./toolsPlagiarism";
import { REPORTS_TOOLS } from "./toolsReports";
import { LEADS_TOOLS } from "./toolsLeads";
import { CONTEXT_TOOLS } from "./toolsContext";
import { PUBLISH_TOOLS } from "./toolsPublish";
import { AI_READY_TOOLS } from "./toolsAiReady";
import { rawQuery } from "@/lib/db/raw";
import { findStriking } from "@/lib/striking/query";
import { findCannibalization } from "@/lib/cannibalization/query";
import { findRelatedIntent } from "@/lib/cannibalization/related";
import {
  type DayWindow, type MetricSum, type PageSum, type QuerySum,
  lastDaysWindow, previousDayWindow, clampDays, byClicks, foldPages, scopeToPage, sumOf,
  toMetrics, avgPosition, pageQuerySource, summaryNote, noPageNote, noQueryRowsNote, storedFromNote,
  readRollup, readPages, readQueries, readPageQueriesDaily, readSummaryQueries,
  pageQueryHistoryBounds, queryHistoryCovers, firstStoredDay,
} from "@/lib/gsc/performance";
import { QUERY_PAGE_DAILY_DAYS } from "@/lib/gsc/reportData";

export type { McpTool, ToolCost };

// ─── tools ──────────────────────────────────────────────────────────────────────

const CORE_TOOLS: McpTool[] = [
  {
    name: "list_sites",
    cost: "local",
    description:
      "List every site connected to this OpenGSC instance (all Google accounts), with tags and last-sync info. Call this first to discover what data is available and to get exact site identifiers for the other tools.",
    inputSchema: { type: "object", properties: {} },
    handler: async (userId) => {
      const sites = await prisma.site.findMany({
        where: { userId },
        select: { id: true, url: true, siteId: true, tags: true, lastSitemapSync: true, createdAt: true },
        orderBy: { url: "asc" },
      });
      return {
        count: sites.length,
        sites: sites.map(s => ({ id: s.id, url: s.url, gscProperty: s.siteId, tags: s.tags ?? null })),
      };
    },
  },

  {
    name: "get_search_performance",
    cost: "local",
    description:
      "Google Search Console web-search performance for one site from the local metrics store: totals (clicks, impressions, CTR, avg position) plus the top rows grouped by query or page over a window of whole days. Use dimension=query for keyword analysis, dimension=page to find top/weak pages. Pass `page` to see the queries that drive ONE specific page. Every answer carries the window it was computed over (`window`): normally the last `days` days ending two days back, where Search Console's numbers are final. Where the day-by-day rows for a site or a page do not reach that far back, the answer is the stored 90-day summary instead and `note` says so.",
    inputSchema: {
      type: "object",
      properties: {
        site: siteArg,
        days: { type: "number", description: "Window length in whole days (default 28, max 480). The window ends two days back, where Search Console's data is final." },
        dimension: { type: "string", enum: ["query", "page"], description: "Group rows by search query (default) or by page URL" },
        page: { type: "string", description: "Optional: one page. A full URL or a path (e.g. /pricing) matches that page alone; a fragment matches every page containing it. With dimension=query (the default) returns the queries that drive this page; with dimension=page returns the matching page(s). Day-by-day rows for a page's queries cover 28 days; a longer window is answered from the stored 90-day summary." },
        limit: { type: "number", description: "Max rows to return (default 50, max 500)" },
      },
      required: ["site"],
    },
    handler: async (userId, args) => {
      const site = await resolveSite(userId, args.site);
      const days = clampDays(args.days, 28, 480);
      const byPage = args.dimension === "page";
      const take = lim(args.limit, 50, 500);
      const wanted = String(args.page ?? "").trim();
      const notes: string[] = [];
      let w = lastDaysWindow(days);

      // Pages and totals always come from the per-page day rows; a `page` argument first
      // narrows them to that page.
      const readScopedPages = async (): Promise<PageSum[]> =>
        byClicks(foldPages(scopeToPage(await readPages(site.id, w, wanted || undefined), wanted), site.url));

      // One page's queries live in the query×page rows: day by day for 28 days, and as one
      // 90-day summary beyond that — which answers only for its own window.
      let pageQueries: QuerySum[] = [];
      if (wanted && !byPage) {
        const source = pageQuerySource(w, days <= QUERY_PAGE_DAILY_DAYS ? await pageQueryHistoryBounds(site.id) : null);
        if (source === "daily") {
          pageQueries = await readPageQueriesDaily(site.id, w, wanted);
        } else {
          // Only a summary that has the page answers in its window; a page the summary has
          // never seen keeps the window that was asked for and is reported as empty there.
          const summary = await readSummaryQueries(site.id, wanted);
          if (summary?.rows.length) {
            w = summary.window;
            pageQueries = summary.rows;
            notes.push(summaryNote(`the queries of "${wanted}"`, w, days));
          }
        }
      }

      let pages: PageSum[] = [];
      let queries: QuerySum[] = pageQueries;
      let totals: MetricSum;
      if (wanted) {
        pages = await readScopedPages();
        totals = sumOf(pages);
        if (!pages.length) notes.push(noPageNote(wanted, w));
      } else if (byPage) {
        pages = await readScopedPages();
        totals = await readRollup(site.id, w);
      } else {
        // The site's queries come from the per-day query history when it covers the window,
        // and from the 90-day summary when it does not (see queryHistoryCovers).
        if (await queryHistoryCovers(site.id, site.queryHistoryFrom, w)) queries = await readQueries(site.id, w);
        if (!queries.length) {
          const summary = await readSummaryQueries(site.id);
          if (summary) {
            w = summary.window;
            queries = summary.rows;
            notes.push(summaryNote("this site's queries", w, days));
          } else {
            notes.push(noQueryRowsNote());
          }
        }
        totals = await readRollup(site.id, w);
      }

      notes.push(...storedFromNote(await firstStoredDay(site.id), w));

      const key = byPage ? "page" : "query";
      const rows = (byPage ? pages : queries).slice(0, take).map((r) => ({
        [key]: byPage ? (r as PageSum).url : (r as QuerySum).query,
        ...toMetrics(r),
      }));
      return {
        site: site.url,
        window: w,
        days: w.days,
        totals: toMetrics(totals),
        rows,
        ...(notes.length ? { note: notes.join(" ") } : {}),
      };
    },
  },
  {
    name: "get_striking_distance",
    cost: "local",
    description:
      "Striking-distance keywords: query + page pairs ranking just off the top (default positions 4–20) with real impression volume — the fastest ranking wins. " +
      "Covers one site or the whole portfolio (site=\"all\"); every pair of every site is considered. Sorted by estGainClicks: the extra clicks the pair would get at position 3 with today's impressions (benchmark CTR) — for ordering, not a forecast. " +
      "Data is the 90-day query+page total from the last Search Console sync; `window` gives its dates (there is no shorter period to choose).",
    inputSchema: {
      type: "object",
      properties: {
        site: siteOrAllArg,
        positionFrom: { type: "number", description: "Lower bound of the position band (default 4)" },
        positionTo: { type: "number", description: "Upper bound of the position band, inclusive of the whole position (default 20 = up to 20.9)" },
        minImpressions: { type: "number", description: "Minimum impressions over the 90 days (default 10)" },
        sort: { type: "string", enum: ["gain", "impressions"], description: "gain (default) or impressions" },
        limit: { type: "number", description: "Max rows (default 50, max 500)" },
      },
    },
    handler: async (userId, args) => {
      const sites = await resolveSites(userId, args.site);
      if (!sites.length) return { keywords: [], note: "No sites connected." };
      const posFrom = Math.min(100, Math.max(1, Math.floor(Number(args.positionFrom ?? 4)) || 4));
      const posTo = Math.max(posFrom, Math.min(100, Math.floor(Number(args.positionTo ?? 20)) || 20));
      const limit = lim(args.limit, 50, 500);
      const res = await findStriking(sites.map(s => ({ id: s.id, url: s.url, tags: s.tags })), {
        posFrom, posTo: posTo + 0.99,
        minImpressions: Math.max(1, Number(args.minImpressions ?? 10) || 10),
        limit: 20000,
      });
      const rows = args.sort === "impressions" ? [...res.rows].sort((a, b) => b.impressions - a.impressions) : res.rows;
      return {
        sites: sites.map(s => s.url),
        positionBand: [posFrom, posTo],
        window: res.window,
        ...(res.mixedWindows ? { note: "Sites were last synced on different days; window shows the most recent." } : {}),
        total: res.total,
        keywords: rows.slice(0, limit).map(r => ({
          ...(sites.length > 1 ? { site: r.siteName } : {}),
          query: r.query,
          page: r.fullUrl,
          impressions: r.impressions,
          clicks: r.clicks,
          ctrPercent: r.ctr,
          avgPosition: r.position,
          estGainClicks: r.gain,
        })),
      };
    },
  },

  {
    name: "get_cannibalization",
    cost: "local",
    description:
      "Cannibalization for one site or the portfolio (site=\"all\"). mode=exact (default) returns queries where two or more of a site's URLs each take ≥10% of the impressions within 20 positions of each other (branded queries skipped); isTrue marks pairs whose pages' own top queries overlap. " +
      "mode=related deterministically finds different query wordings with similar intent and conflicting ranking URLs, with confidence, page roles, winner changes (flipFlops, from per-day data of the last 28 days — see dailyWindow; null until the instance has synced it) and review-only recommendations. " +
      "Local: no LLM, live SERP or paid call, never changes pages/canonicals/redirects. Volumes are the 90-day query+page total from the last sync; `window` gives the dates.",
    inputSchema: {
      type: "object",
      properties: {
        site: siteOrAllArg,
        mode: { type: "string", enum: ["exact", "related"], description: "exact (default) or related intent conflicts" },
        minImpressions: { type: "number", description: "Minimum impressions per query across its competing pages (default 30)" },
        limit: { type: "number", description: "Max queries / conflicts (default 30, max 200)" },
      },
    },
    handler: async (userId, args) => {
      const sites = await resolveSites(userId, args.site);
      if (!sites.length) return { conflicts: [], note: "No sites connected." };
      const minImpr = Math.max(1, Number(args.minImpressions ?? 30) || 30);
      const take = lim(args.limit, 30, 200);
      const scope = sites.map(s => ({ id: s.id, url: s.url, siteId: s.siteId, tags: s.tags }));

      if (args.mode === "related") {
        const res = await findRelatedIntent(scope, { minImpressions: minImpr, limit: take });
        return {
          sites: sites.map(s => s.url),
          mode: "related",
          window: res.window,
          dailyWindow: res.dailyWindow,
          total: res.total,
          relatedConflicts: res.groups,
          methodology: { deterministic: true, paidCalls: 0, candidateIndex: ["query_tokens", "ranking_urls"], autoActions: false },
          truncated: res.truncated,
        };
      }

      const res = await findCannibalization(scope, { minImpressions: minImpr, limit: take });
      return {
        sites: sites.map(s => s.url),
        window: res.window,
        total: res.total,
        conflicts: res.groups.map(g => ({
          ...(sites.length > 1 ? { site: g.siteName } : {}),
          query: g.query,
          isTrue: g.isTrue,
          totalImpressions: g.impressions,
          urls: g.pages.map(p => ({
            url: p.fullUrl, sharePercent: p.share, clicks: p.clicks, impressions: p.impressions,
            position: p.position, topQuery: p.topQuery,
          })),
        })),
      };
    },
  },

  {
    name: "get_rank_tracker",
    cost: "local",
    description:
      "Tracked keyword rankings (Rank Tracker): every tracked keyword for a site with its latest SERP position check and the previous one for direction, plus country/device. Position 0/null means not found in the checked depth.",
    inputSchema: { type: "object", properties: { site: siteArg }, required: ["site"] },
    handler: async (userId, args) => {
      const site = await resolveSite(userId, args.site);
      const keywords = await prisma.trackedKeyword.findMany({ where: { siteId: site.id }, orderBy: { keyword: "asc" } });
      return {
        site: site.url,
        count: keywords.length,
        keywords: keywords.map(k => ({
          keyword: k.keyword,
          country: k.country,
          device: k.device,
          latestPosition: k.lastPosition,
          previousPosition: k.prevPosition,
          bestPosition: k.bestPosition,
          rankingUrl: k.lastUrl,
          lastCheckedAt: k.lastCheckedAt,
        })),
      };
    },
  },

  {
    name: "get_aeo_visibility",
    cost: "local",
    description:
      "AI answer-engine visibility (AEO Tracker): tracked real-user questions and whether this site gets cited/mentioned when they are asked to ChatGPT, Perplexity, Claude, and Grok — latest result per engine per question. Use to assess AI-search presence and find questions where the site is invisible.",
    inputSchema: { type: "object", properties: { site: siteArg }, required: ["site"] },
    handler: async (userId, args) => {
      const site = await resolveSite(userId, args.site);
      const questions = await prisma.trackedQuestion.findMany({ where: { siteId: site.id }, orderBy: { createdAt: "asc" } });
      return {
        site: site.url,
        questions: questions.map(q => {
          let engines: unknown = null;
          try { engines = q.lastResults ? JSON.parse(q.lastResults) : null; } catch { engines = q.lastResults; }
          return { question: q.question, lastCheckedAt: q.lastCheckedAt, engines };
        }),
      };
    },
  },

  {
    name: "get_backlinks",
    cost: "local",
    description:
      "The site's curated backlink inventory (Backlinks Checker): each tracked backlink with liveness (is the link still present) and indexed status, plus summary counts. This is the user's own link list — for competitor backlinks use get_link_mentions.",
    inputSchema: {
      type: "object",
      properties: { site: siteArg, limit: { type: "number", description: "Max rows (default 100, max 500)" } },
      required: ["site"],
    },
    handler: async (userId, args) => {
      const site = await resolveSite(userId, args.site);
      const links = await prisma.backlink.findMany({ where: { siteId: site.id }, orderBy: { addedAt: "desc" }, take: lim(args.limit, 100, 500) });
      return {
        site: site.url,
        summary: {
          total: links.length,
          alive: links.filter(l => l.isAlive === true).length,
          dead: links.filter(l => l.isAlive === false).length,
          indexed: links.filter(l => l.xrStatus === "indexed").length,
        },
        backlinks: links.map(l => ({ url: l.url, title: l.title, alive: l.isAlive, indexedStatus: l.xrStatus, aliveCheckedAt: l.aliveChecked, addedAt: l.addedAt })),
      };
    },
  },

  {
    name: "get_link_mentions",
    cost: "local",
    description:
      "Link Monitor data: fresh quality backlinks recently earned by the WATCHED COMPETITOR BRANDS (pulled from Ahrefs; in-content, DR-filtered), plus multi-linker domains — sites that link to 2+ watched brands and are therefore prime outreach targets. Use for link prospecting and digital-PR ideas.",
    inputSchema: {
      type: "object",
      properties: {
        brand: { type: "string", description: "Optional: filter to one watched brand domain" },
        limit: { type: "number", description: "Max mention rows (default 100, max 500)" },
      },
    },
    handler: async (userId, args) => {
      const brand = String(args.brand ?? "").trim().toLowerCase();
      // Column values straight out of rawQuery: pass-through fields stay `unknown`, the ones the
      // code coerces anyway (Number()/!!) never need a narrower type.
      type MentionRow = { brand: unknown; urlFrom: unknown; domainFrom: unknown; title: unknown; anchor: unknown; drFrom: unknown; firstSeen: unknown; dofollow: unknown };
      type TopDomainRow = { domainFrom: unknown; brandsLinked: unknown; links: unknown; maxDr: unknown };
      type WatchedBrandRow = { domain: unknown };
      try {
        const mentions = await rawQuery<MentionRow[]>(
          `SELECT brand, urlFrom, domainFrom, title, anchor, drFrom, firstSeen, dofollow FROM "LinkMention"
           WHERE userId = ? ${brand ? "AND brand = ?" : ""} ORDER BY firstSeen DESC LIMIT ${lim(args.limit, 100, 500)}`,
          ...(brand ? [userId, brand] : [userId]));
        const topDomains = await rawQuery<TopDomainRow[]>(
          `SELECT domainFrom, COUNT(DISTINCT brand) as brandsLinked, COUNT(*) as links, MAX(drFrom) as maxDr
           FROM "LinkMention" WHERE userId = ? GROUP BY domainFrom HAVING COUNT(DISTINCT brand) >= 2
           ORDER BY brandsLinked DESC, links DESC LIMIT 50`, userId);
        const brands = await rawQuery<WatchedBrandRow[]>(`SELECT domain FROM "LinkWatchBrand" WHERE userId = ?`, userId);
        return {
          watchedBrands: brands.map(b => b.domain),
          multiLinkerDomains: topDomains.map(d => ({ domain: d.domainFrom, brandsLinked: Number(d.brandsLinked), links: Number(d.links), maxDr: Number(d.maxDr) })),
          mentions: mentions.map(m => ({ brand: m.brand, from: m.urlFrom, domain: m.domainFrom, title: m.title, anchor: m.anchor, dr: Number(m.drFrom), firstSeen: m.firstSeen, dofollow: !!m.dofollow })),
        };
      } catch {
        return { watchedBrands: [], multiLinkerDomains: [], mentions: [], note: "Link Monitor has no data yet — the user can set it up under SEO Tools → Link Monitor." };
      }
    },
  },

  {
    name: "get_site_health",
    cost: "local",
    description:
      "Site health snapshot: SSL certificate status/expiry, Google Safe Browsing verdict, VirusTotal reputation, and Core Web Vitals (PageSpeed, mobile) — as last checked by the app.",
    inputSchema: { type: "object", properties: { site: siteArg }, required: ["site"] },
    handler: async (userId, args) => {
      const site = await resolveSite(userId, args.site);
      const health = await prisma.siteHealth.findUnique({ where: { siteId: site.id } });
      if (!health) return { site: site.url, note: "No health check has been run for this site yet." };
      const parse = (s: string | null) => { try { return s ? JSON.parse(s) : null; } catch { return s; } };
      return {
        site: site.url,
        checkedAt: health.checkedAt,
        ssl: parse(health.sslData),
        safeBrowsing: parse(health.safeBrowsing),
        coreWebVitals: parse(health.vitals),
        virusTotal: parse(health.virusTotal),
      };
    },
  },

  {
    name: "get_indexing_status",
    cost: "local",
    description:
      "Indexing overview for a site: sitemap URL counts grouped by known Google index status, and the most recent URL Inspection results. Large 'unknown/not inspected' counts mean inspection coverage is thin, not that pages are deindexed.",
    inputSchema: {
      type: "object",
      properties: { site: siteArg, limit: { type: "number", description: "Max recent inspections to include (default 25, max 100)" } },
      required: ["site"],
    },
    handler: async (userId, args) => {
      const site = await resolveSite(userId, args.site);
      const byStatus = await prisma.sitemapUrl.groupBy({
        by: ["googleStatus"], where: { siteId: site.id }, _count: { _all: true },
      });
      const recent = await prisma.pageInspection.findMany({
        where: { siteId: site.id },
        orderBy: { lastInspect: "desc" },
        take: lim(args.limit, 25, 100),
      });
      return {
        site: site.url,
        sitemapUrlCounts: byStatus.map(s => ({ status: s.googleStatus ?? "not inspected", count: s._count._all })),
        recentInspections: recent.map(r => ({ url: r.url, status: r.status, lastCrawl: r.lastCrawl, inspectedAt: r.lastInspect })),
      };
    },
  },
  {
    name: "get_site_audit",
    cost: "local",
    description:
      "Latest technical Site Audit from OpenGSC's built-in crawler: health score and issue counts across HTTP/redirects, metadata, canonicals/robots, HTML structure, JSON-LD/social metadata, links, mixed content, security headers and response time, plus affected URLs for one issue. This is the runtime Site Audit only; it does not combine AI Visibility or SEO Tools → GEO data. If no audit exists, tell the user to run one in the site's Audit tab.",
    inputSchema: {
      type: "object",
      properties: {
        site: siteArg,
        issue: { type: "string", description: "Optional issue code to list affected pages for (e.g. broken_links, title_missing, description_too_short, thin_content)" },
        limit: { type: "number", description: "Max affected pages to return (default 30, max 200)" },
      },
      required: ["site"],
    },
    handler: async (userId, args) => {
      const site = await resolveSite(userId, args.site);
      const audit = await prisma.siteAudit.findFirst({
        where: { siteId: site.id, status: "completed" },
        orderBy: { startedAt: "desc" },
      });
      if (!audit) return { site: site.url, note: "No completed audit yet — the user can run one in the site's Audit tab (built-in crawler, free)." };
      const summary = audit.summary ? JSON.parse(audit.summary) : null;
      const issue = String(args.issue ?? "").trim();
      let affectedPages: unknown[] = [];
      if (issue) {
        const pages = await prisma.siteAuditPage.findMany({
          where: { auditId: audit.id, issues: { contains: `"${issue}"` } },
          take: lim(args.limit, 30, 200),
        });
        affectedPages = pages.map(p => ({
          url: p.url, httpStatus: p.httpStatus, title: p.title, wordCount: p.wordCount, loadMs: p.loadMs,
          issues: p.issues ? JSON.parse(p.issues) : [],
          brokenLinks: p.brokenLinks ? JSON.parse(p.brokenLinks) : [],
        }));
      }
      return {
        site: site.url,
        auditId: audit.id,
        auditedAt: audit.finishedAt,
        pagesCrawled: audit.pagesCrawled,
        summary,
        verification: audit.verification ? JSON.parse(audit.verification) : null,
        baselineAuditId: audit.baselineAuditId,
        ...(issue ? { issue, affectedPages } : {}),
      };
    },
  },
  {
    name: "compare_periods",
    cost: "local",
    description:
      "Period-over-period comparison from the local metrics store: the last N days vs the equally long period right before it, grouped by query or page — both windows whole days, ending two days back where Search Console's numbers are final. Returns the site's totals for both periods plus the biggest winners, losers, new entries, and lost entries — answers which queries or pages improved or declined against the previous period, without any external API call. Queries are compared from the per-day query history; when it does not reach back over both periods yet, the answer says so (`available: false`) instead of reading missing days as a drop.",
    inputSchema: {
      type: "object",
      properties: {
        site: siteArg,
        days: { type: "number", description: "Length of each period in whole days; the last N days vs the N days before that (default 28, max 240). The current period ends two days back." },
        dimension: { type: "string", enum: ["query", "page"], description: "Compare by search query (default) or by page URL" },
        limit: { type: "number", description: "Max rows per list — winners/losers/new/lost (default 15, max 50)" },
      },
      required: ["site"],
    },
    handler: async (userId, args) => {
      const site = await resolveSite(userId, args.site);
      const days = clampDays(args.days, 28, 240);
      const byPage = args.dimension === "page";
      const take = lim(args.limit, 15, 50);
      const curr = lastDaysWindow(days);
      const prev = previousDayWindow(curr);
      const notes: string[] = [];

      // Pages come from the per-page day rows, queries from the per-day query history. A
      // window the history does not cover is not compared: a missing day would read as a drop.
      const covered = byPage ? true : await queryHistoryCovers(site.id, site.queryHistoryFrom, prev) && await queryHistoryCovers(site.id, site.queryHistoryFrom, curr);
      if (!byPage && !covered) {
        notes.push(`The per-day query history for this site does not cover ${prev.from} to ${curr.to} yet (it is still backfilling, the sync has not run since, or the table is not created yet — an update runs \u0060npx prisma db push\u0060). Compare fewer days, or use dimension=page.`);
      }

      type Row = MetricSum & { key: string };
      const read = async (w: DayWindow): Promise<Map<string, Row>> => {
        const rows: Row[] = byPage
          ? foldPages(await readPages(site.id, w), site.url).map((r) => ({ ...r, key: r.url }))
          : covered
            ? (await readQueries(site.id, w)).map((r) => ({ ...r, key: r.query }))
            : [];
        return new Map(rows.map((r) => [r.key, r]));
      };
      const [curMap, prevMap] = await Promise.all([read(curr), read(prev)]);

      const joined: { key: string; clicksDelta: number; cur?: Row; prev?: Row }[] = [];
      for (const [key, c] of curMap) joined.push({ key, cur: c, prev: prevMap.get(key), clicksDelta: c.clicks - (prevMap.get(key)?.clicks ?? 0) });
      for (const [key, p] of prevMap) if (!curMap.has(key)) joined.push({ key, prev: p, clicksDelta: -p.clicks });

      const fmt = (j: (typeof joined)[number]) => ({
        [byPage ? "page" : "query"]: j.key,
        clicks: { current: j.cur?.clicks ?? 0, previous: j.prev?.clicks ?? 0, delta: j.clicksDelta },
        impressions: { current: j.cur?.impressions ?? 0, previous: j.prev?.impressions ?? 0 },
        avgPosition: { current: j.cur ? avgPosition(j.cur) : null, previous: j.prev ? avgPosition(j.prev) : null },
      });
      const list = (pick: (j: (typeof joined)[number]) => boolean, dir: "desc" | "asc") =>
        joined.filter(pick).sort((a, b) => dir === "desc" ? b.clicksDelta - a.clicksDelta : a.clicksDelta - b.clicksDelta).slice(0, take).map(fmt);

      const [curTotals, prevTotals] = await Promise.all([readRollup(site.id, curr), readRollup(site.id, prev)]);
      notes.push(...storedFromNote(await firstStoredDay(site.id), prev, "previous period"));

      return {
        site: site.url,
        window: {
          days,
          currentFrom: curr.from,
          currentTo: curr.to,
          previousFrom: prev.from,
          previousTo: prev.to,
        },
        available: byPage || covered,
        totals: {
          clicks: { current: curTotals.clicks, previous: prevTotals.clicks, delta: curTotals.clicks - prevTotals.clicks },
          impressions: { current: curTotals.impressions, previous: prevTotals.impressions, delta: curTotals.impressions - prevTotals.impressions },
          avgPosition: { current: avgPosition(curTotals), previous: avgPosition(prevTotals) },
        },
        winners: list((j) => Boolean(j.cur && j.prev) && j.clicksDelta > 0, "desc"),
        losers: list((j) => Boolean(j.cur && j.prev) && j.clicksDelta < 0, "asc"),
        new: list((j) => Boolean(j.cur) && !j.prev, "desc"),
        lost: list((j) => !j.cur && Boolean(j.prev), "asc"),
        ...(notes.length ? { note: notes.join(" ") } : {}),
      };
    },
  },
  {
    name: "query_gsc_live",
    cost: "quota",
    description:
      "LIVE Google Search Console query (calls Google's Search Analytics API through the user's own OAuth token — free, but uses Google's daily quota; prefer get_search_performance for query/page data that's already synced). Use this when you need dimensions the local store doesn't have: country, device, date, or their combinations. For an exact window pass startDate and endDate instead of days. scope \"generativeAi\" returns clicks, impressions and CTR from generative AI features only (AI Overviews, AI Mode; data from 2026-05-18) — no query dimension, no position.",
    inputSchema: {
      type: "object",
      properties: {
        site: siteArg,
        days: { type: "number", description: "Lookback window in days (default 28, max 480); ignored when startDate/endDate are given" },
        startDate: { type: "string", description: "First day, YYYY-MM-DD, included. Pass with endDate; overrides days." },
        endDate: { type: "string", description: "Last day, YYYY-MM-DD, included. Pass with startDate." },
        dimensions: {
          type: "array",
          items: { type: "string", enum: ["query", "page", "country", "device", "date"] },
          description: "GSC dimensions to group by, e.g. [\"country\"] or [\"query\",\"device\"] (default [\"country\"])",
        },
        scope: {
          type: "string",
          enum: [GENERATIVE_AI_SCOPE],
          description: "\"generativeAi\": generative AI features only (no query dimension, no position). Omit for overall.",
        },
        limit: { type: "number", description: "Max rows (default 50, max 250)" },
      },
      required: ["site"],
    },
    handler: async (userId, args) => {
      const site = await resolveSite(userId, args.site);
      const dims = (Array.isArray(args.dimensions) && args.dimensions.length ? args.dimensions : ["country"])
        .map(String).filter(d => ["query", "page", "country", "device", "date"].includes(d)).slice(0, 3);
      // An explicit range wins over `days`: the tool used to drop it and answer the last 28 days.
      const range = explicitRange(args.startDate, args.endDate);
      const scope = liveScope(args.scope, dims);
      const days = range?.days ?? Math.min(480, Math.max(1, parseInt(String(args.days ?? 28), 10) || 28));
      const startDate = range?.startDate ?? isoDaysAgo(days);
      const endDate = range?.endDate ?? isoDaysAgo(0);
      const accounts = await getUserGoogleAccounts(userId);
      if (!accounts.length) throw new Error("No Google account connected to this instance.");
      const res = await queryGscWithStatus(accounts, site.siteId, {
        startDate, endDate, dimensions: dims, rowLimit: lim(args.limit, 50, 250), scope,
      });
      // Said out loud: an empty list used to stand for both "no data" and "Google refused".
      if (res.failure) throw new Error(`Google Search Console did not answer (${res.failure}): ${res.detail ?? "no detail given"}`);
      return {
        site: site.url,
        days,
        startDate,
        endDate,
        ...(scope ? { scope } : {}),
        dimensions: dims,
        rows: res.rows.map(r => ({
          keys: r.keys, clicks: r.clicks ?? 0, impressions: r.impressions ?? 0, ctrPercent: pct(r.ctr ?? 0),
          // Google gives no position for generative AI features; a 0 would read as a rank.
          ...(scope ? {} : { avgPosition: r1(r.position ?? 0) }),
        })),
        ...(scope && !res.rows.length
          ? { note: "Google returned no rows: no generative AI impressions for this property and period (data starts 2026-05-18)." }
          : {}),
      };
    },
  },

  {
    name: "inspect_url",
    cost: "quota",
    description:
      "LIVE Google URL Inspection for up to 10 URLs (calls Google's URL Inspection API through the user's own OAuth token — free, but Google caps inspections per day; results are also cached into the app's Indexing tab). Returns index verdict, coverage state, last crawl, Google-selected canonical, and robots state per URL.",
    inputSchema: {
      type: "object",
      properties: {
        site: siteArg,
        urls: { type: "array", items: { type: "string" }, description: "1–10 absolute URLs on this site to inspect" },
      },
      required: ["site", "urls"],
    },
    handler: async (userId, args) => {
      const site = await resolveSite(userId, args.site);
      const urls = (Array.isArray(args.urls) ? args.urls : []).map(String).filter(u => u.startsWith("http")).slice(0, 10);
      if (!urls.length) throw new Error("Pass 1–10 absolute URLs in `urls`.");

      // Quota ledger (wave-oct T4): inspect_url, the manual button and the auto queue all draw
      // on the same 2,000/day-per-property pool, counted in America/Los_Angeles days. On a day
      // Google already answered 429 for this property, fail fast instead of making calls that
      // are guaranteed to come back 429. (quota.ts from src/lib/indexing would be the cleaner
      // import, but the T4 contour may only change this handler body, not the imports.)
      const ptDay = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(d);
      const today = ptDay(new Date());
      const ledgerKey = { property_day: { property: site.siteId, day: today } };
      const ledgerRow = await prisma.inspectionQuota.findUnique({ where: ledgerKey }).catch(() => null);
      if (ledgerRow?.exhaustedAt && ptDay(new Date(ledgerRow.exhaustedAt)) === today) {
        throw new Error(
          `Google's URL Inspection quota for this property is exhausted for today (${ledgerRow.used}/2000 used) ` +
          `and resets at midnight Pacific time. Manual checks and the auto queue share this pool.`,
        );
      }

      const accounts = await getUserGoogleAccounts(userId);
      if (!accounts.length) throw new Error("No Google account connected to this instance.");

      const results: unknown[] = [];
      for (const url of urls) {
        let done = false;
        for (const account of accounts) {
          try {
            const sc = google.searchconsole({ version: "v1", auth: makeOAuth2(account) });
            const res = await sc.urlInspection.index.inspect({
              requestBody: { inspectionUrl: url, siteUrl: site.siteId },
            });
            const r = res.data.inspectionResult?.indexStatusResult;
            const status = r?.coverageState ?? r?.verdict ?? "UNKNOWN";
            results.push({
              url,
              verdict: r?.verdict ?? null,
              coverageState: r?.coverageState ?? null,
              lastCrawl: r?.lastCrawlTime ?? null,
              googleCanonical: r?.googleCanonical ?? null,
              userCanonical: r?.userCanonical ?? null,
              robotsState: r?.robotsTxtState ?? null,
              indexingState: r?.indexingState ?? null,
            });
            // Keep the app's Indexing tab in sync with what the agent just fetched.
            await prisma.pageInspection.upsert({
              where: { siteId_url: { siteId: site.id, url } },
              create: { siteId: site.id, url, status, lastCrawl: r?.lastCrawlTime ? new Date(r.lastCrawlTime) : null },
              update: { status, lastCrawl: r?.lastCrawlTime ? new Date(r.lastCrawlTime) : null, lastInspect: new Date() },
            }).catch(() => {});
            done = true;
            break;
          } catch { /* try next linked account */ }
        }
        if (!done) results.push({ url, error: "inspection_failed (no linked account has access to this property, or quota exhausted)" });
      }

      // Account the spend: every URL hit the API at least once (retries included in the total
      // would need per-account counting; one per URL is the honest floor). Manual use — the
      // `auto` column stays for the scheduler's share.
      const answered = results.filter(r => !(r as { error?: string }).error).length;
      const errored = results.length - answered;
      await prisma.inspectionQuota.upsert({
        where: ledgerKey,
        create: { property: site.siteId, day: today, used: results.length, errors: errored },
        update: { used: { increment: results.length }, errors: errored ? { increment: errored } : undefined },
      }).catch(() => {});
      return { site: site.url, inspected: results, quota: { day: today, spent: results.length } };
    },
  },

  {
    name: "get_capabilities",
    cost: "local",
    description:
      "Instance overview — call this first if unsure what's available: server version, connected sites count, how fresh the synced GSC data is, which optional modules (rank tracker, AEO, Link Monitor, audits, GEO, indexer, GA4, Clarity, Bing/Yandex) actually contain data, and every tool grouped by what it costs to call. Saves you from calling tools that will come back empty, and from calling a paid one by accident.",
    inputSchema: { type: "object", properties: {} },
    handler: async (userId) => {
      const [sites, metricCount, latestMetric, keywords, questions, audits] = await Promise.all([
        prisma.site.count({ where: { userId } }),
        prisma.dailyMetric.count({ where: { site: { userId } } }),
        prisma.dailyMetric.findFirst({ where: { site: { userId } }, orderBy: { date: "desc" }, select: { date: true } }),
        prisma.trackedKeyword.count({ where: { site: { userId } } }),
        prisma.trackedQuestion.count({ where: { site: { userId } } }),
        prisma.siteAudit.count({ where: { site: { userId }, status: "completed" } }),
      ]);
      let linkMentions = 0;
      try {
        const rows = await rawQuery<{ c: unknown }[]>(`SELECT COUNT(*) as c FROM "LinkMention" WHERE userId = ?`, userId);
        linkMentions = Number(rows?.[0]?.c ?? 0);
      } catch { /* not migrated */ }
      const extra = await dataModuleCounts(userId);
      // How much third-party metric data is actually loaded. Reported because the metrics
      // tools are read-only: an agent that sees 0 here knows the cache is empty and that no
      // tool it can call will fill it, rather than reading an empty answer as a real one.
      const metricCounts = async (table: string, where = "") => {
        try {
          const rows = await rawQuery<{ c: unknown }[]>(`SELECT COUNT(*) as c FROM "${table}" ${where}`);
          return Number(rows?.[0]?.c ?? 0);
        } catch { return 0; }
      };
      const [cachedKeywords, cachedDomains, refDomainRows, competitorKeywords] = await Promise.all([
        metricCounts("KeywordMetricCache"),
        metricCounts("DomainMetricCache"),
        metricCounts("RefDomainRow"),
        metricCounts("CompetitorKeyword"),
      ]);
      const named = (c: ToolCost) => MCP_TOOLS.filter(t => (t.cost ?? "local") === c).map(t => t.name);
      return {
        server: "opengsc",
        version: pkg.version,
        toolCount: MCP_TOOLS.length,
        tools: {
          local: named("local"),
          quota: named("quota"),
          net: named("net"),
          paid: named("paid"),
        },
        data: {
          sites,
          gscMetricRows: metricCount,
          latestMetricDate: latestMetric?.date ?? null,
          trackedKeywords: keywords,
          aeoQuestions: questions,
          completedAudits: audits,
          linkMonitorMentions: linkMentions,
          cachedKeywordMetrics: cachedKeywords,
          cachedDomainMetrics: cachedDomains,
          backlinkProfileRows: refDomainRows,
          competitorKeywords,
          ...(extra as object),
        },
        notes:
          "local = reads this instance's database; free and instant. " +
          "quota = calls a Google API on the owner's OAuth; free but quota-limited. " +
          "net = fetches a third-party page. " +
          "paid = spends the OWNER'S OWN AI credits and refuses to run without confirm: true — ask the user first, and prefer get_optimization_brief, which gives you the same material for free. " +
          "The Ahrefs/Semrush/Majestic/Keys.so metric tools (get_keyword_metrics, get_domain_metrics, get_backlink_profile, get_competitor_gap, get_yandex_ai_answers) are local reads of a cache the human fills by hand — they cannot fetch, so an empty result means 'not loaded yet', never 'zero'.",
      };
    },
  },
  {
    name: "execute_sql_query",
    cost: "local",
    // Free-form SQL over the whole database is the owner's tool: a member's role is meant to bound
    // what they can see, and no query filter is a tight enough fence for that.
    capability: "manageSecrets",
    description:
      "Owner only. Run a custom read-only SELECT (or WITH…SELECT) query over the local database — for cohorts, cross-table joins, and aggregations the standard tools don't cover. Useful tables: Site, DailyMetric, TrackedKeyword, RankCheck, TrackedQuestion, AeoCheck, Backlink, SitemapUrl, PageInspection, PageInspectionHistory, SiteHealth, SiteAudit, SiteAuditPage, LinkWatchBrand, LinkMention, DrCache, AlertEvent, Digest, ContentGroup, TopicCluster; sqlite_master (SQLite) or information_schema (MySQL) for schema discovery. Credentials are not readable: tables such as User, Account, Session, Membership, InstanceSetting, BlogConnection and DropProxy are refused, and so is any column that holds a token, key, password or similar — name columns explicitly instead of SELECT * on tables that have one (e.g. Site). The connection is read-only and results are capped at 500 rows.",
    inputSchema: {
      type: "object",
      properties: {
        sql: { type: "string", description: "The SELECT SQL query to execute (single statement)" },
      },
      required: ["sql"],
    },
    handler: async (userId, args) => {
      const sql = String(args.sql ?? "").trim().replace(/;+\s*$/, "");
      if (!sql) throw new Error("Missing required argument: sql");

      const url = process.env.DATABASE_URL || "";
      const isMysql = /^(mysql|mariadb):/i.test(url);
      // Layer 1 (both engines): the text. See src/lib/mcp/sqlGuard.ts for all three layers.
      const refused = screenSqlText(sql, isMysql ? "mysql" : "sqlite");
      if (refused) throw new Error(refused);
      let rows: Record<string, unknown>[];

      if (isMysql) {
        // On MySQL there is no local file to open read-only, so the SQLite path below does not
        // apply. The query runs through the same `rawQuery` the rest of the app uses, which means
        // portableSql rewrites `"identifier"` to backticks — so an agent writing the SQLite-style
        // `FROM "Site"` it sees everywhere else in this tool's output still works, and a query
        // already using backticks is left untouched (portableSql only touches double quotes).
        // The text screen and the result filter are the guards on this branch: a MySQL account
        // separate from the app's (e.g. a SELECT-only grant on the app schema) would be a stronger
        // one, but that is a deployment choice, not something the code can enforce on a connection
        // it did not open.
        rows = await rawQuery<Record<string, unknown>[]>(sql);
      } else {
        // True read-only enforcement on SQLite: a separate connection opened with the
        // readonly flag — the engine itself refuses any write no matter how the query
        // text is disguised. prepare() also throws on multi-statement input, and
        // stmt.reader confirms the statement returns rows.
        //
        // Three `turbopackIgnore` markers, and the one that matters is on `process.cwd()`.
        //
        // Turbopack reports "Encountered unexpected file in NFT list" when it decides a route may
        // read arbitrary files at runtime, and then traces the entire project into the build. What
        // triggers that here is not the dynamic imports — it is `path.resolve(process.cwd(), …)`,
        // a filesystem path rooted at the project directory, which the bundler cannot narrow. The
        // warning names this case explicitly and gives the fix in its own text; marking only the
        // imports leaves the warning exactly as it was.
        //
        // The imports keep their markers because neither needs bundling anyway: `path` is built in,
        // and better-sqlite3 is a native addon that has to be resolved from node_modules at
        // runtime.
        const rawPath = url.replace(/^file:/, "").split("?")[0];
        const path = await import(/* turbopackIgnore: true */ "path");
        const dbPath = path.isAbsolute(rawPath)
          ? rawPath
          : path.resolve(/* turbopackIgnore: true */ process.cwd(), rawPath);
        // better-sqlite3 ships no bundled types (@types not installed) — the shape below is only
        // what this block reads: prepare(), stmt.reader, stmt.all(), close().
        // @ts-expect-error -- no declaration file for better-sqlite3
        const { default: Database } = (await import(/* turbopackIgnore: true */ "better-sqlite3")) as {
          default: new (path: string, options: { readonly: true; fileMustExist: true }) => {
            prepare(sql: string): { reader: boolean; all(...params: unknown[]): Record<string, unknown>[] };
            close(): void;
          };
        };
        const db = new Database(dbPath, { readonly: true, fileMustExist: true });
        try {
          // Layer 2: compile with EXPLAIN and refuse any secret table, index or column the query
          // would touch — including through views, CTEs and SELECT *.
          const planRefused = checkSqlitePlan(db, sql);
          if (planRefused) throw new Error(planRefused);
          const stmt = db.prepare(sql);
          if (!stmt.reader) throw new Error("Query does not return rows — only SELECT queries are allowed.");
          rows = stmt.all();
        } finally {
          db.close();
        }
      }

      // Best-effort tenant scoping on top (an instance is normally single-operator,
      // and the credential tables are blocked above — this just keeps obvious
      // cross-user rows out when userId/siteId columns are present in the result).
      const userSites = await prisma.site.findMany({ where: { userId }, select: { id: true } });
      const allowedSiteIds = new Set(userSites.map(s => s.id));
      // Layer 3: drop any result key that looks like a secret, whatever produced it.
      const filtered = stripSecretKeys(rows).filter(row =>
        (row.userId === undefined || row.userId === userId) &&
        (row.siteId === undefined || allowedSiteIds.has(row.siteId as string)));

      return { rowCount: Math.min(filtered.length, 500), truncated: filtered.length > 500, rows: filtered.slice(0, 500) };
    },
  },
];

// The single registry the route handler sees. Order matters only for readability in
// tools/list — agents pick by name, and get_capabilities groups them by cost.
export const MCP_TOOLS: McpTool[] = [...CORE_TOOLS, ...DATA_TOOLS, ...METRICS_TOOLS, ...DEMAND_TOOLS, ...OPTIMIZE_TOOLS, ...OUTREACH_TOOLS, ...SOURCE_AUDIT_TOOLS, ...DROPS_TOOLS, ...PBN_TOOLS, ...SERPMON_TOOLS, ...SERP_CAPTURE_TOOLS, ...META_TOOLS, ...UPTIME_TOOLS, ...CHAINS_TOOLS, ...INDEX_TOOLS, ...MENTIONS_TOOLS, ...VISIBILITY_TOOLS, ...FOOTPRINT_TOOLS, ...BACKLINK_TOX_TOOLS, ...LOCAL_TOOLS, ...TRENDS_TOOLS, ...PLAGIARISM_TOOLS, ...REPORTS_TOOLS, ...LEADS_TOOLS, ...CONTEXT_TOOLS, ...PUBLISH_TOOLS, ...LOGS_TOOLS, ...AI_READY_TOOLS];

// A duplicate name would silently shadow a tool in findTool, and the failure would look
// like "that tool ignores half its arguments" rather than "there are two of them".
// Cheap to assert once at module load, on a list this file no longer owns end to end.
const duplicates = MCP_TOOLS.map(t => t.name).filter((n, i, all) => all.indexOf(n) !== i);
if (duplicates.length) throw new Error(`Duplicate MCP tool name(s): ${[...new Set(duplicates)].join(", ")}`);

export const findTool = (name: string): McpTool | undefined => MCP_TOOLS.find(t => t.name === name);
