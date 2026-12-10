// SERP provider abstraction for the SEO Tools module.
// Supports Serper.dev, DataForSEO, ScrapingRobot, GoAnyAPI, jsonseo, A-Parser and self-hosted SearXNG.
// Keys are passed in from the client (stored in the browser, never on the server), except
// SearXNG: that provider is keyless and addressed by the server-side SEARXNG_BASE_URL.

import { loggedFetch, type CallHandle } from "@/lib/providerLog/log";
import { HEALTHY_SERP_RESULTS } from "@/lib/rankFallback";
import { goanySerp } from "./goanyapi";
import { JSONSEO_PROVIDER_ID, jsonseoSearch } from "./jsonseo";
import { defaultLanguageFor } from "./regions";
import { searxngSearch } from "./searxng";
import { SEARXNG_PROVIDER_ID, serpProviderNeedsKey } from "./serpReadiness";
import {
  APARSER_SERP_OPTION_IDS, APARSER_SERP_PARSERS, aparserSerpOptions, describeAparserRow, mapAparserSerp,
} from "./aparserSerp";
import { aparserOneRequest, resolveBaseUrl, type AparserCreds } from "./aparser";
import {
  dfsLocationParams, parseAparserLocal, parseDfsLocalPack, parseSerperPlaces, supportsLocation,
  type LocalPackEntry,
} from "./localPack";

export type SerpEngine = "google" | "bing" | "yandex";

export interface SerpOptions {
  gl?: string;
  hl?: string;
  location?: string;
  num?: number;
  engine?: SerpEngine;
  /**
   * Where to send the request, for providers that do not have a fixed host.
   *
   * Undefined for every metered provider — their host is a constant inside their own module and
   * always will be. A self-hosted provider (A-Parser) runs on a machine only the user knows
   * about, so the host has to travel with the request the same way the key does.
   */
  baseUrl?: string;
  /** A-Parser thread config ("default" when absent). Ignored by metered providers. */
  configPreset?: string;
  /**
   * A-Parser parser preset ("default" when absent). The stock preset cannot be edited in
   * A-Parser, so a captcha solver (Util::ReCaptcha2 preset) only takes effect through a preset
   * the user saved under their own name. Ignored by metered providers.
   */
  aparserPreset?: string;
  /** Safe-search level for providers that support it (SearXNG today). */
  safesearch?: 0 | 1 | 2;
  /** "day" | "month" | "year", for engines that support a time filter. */
  timeRange?: "day" | "month" | "year";
  /** SearXNG category list; defaults to "general". */
  categories?: string;
  /**
   * Explicit SearXNG engine names ("bing,google cse"). Wins over `engine`; without it the
   * adapter uses SEARXNG_ENGINES (bing + google cse by default).
   */
  searxngEngines?: string[];
}

/**
 * Engines a provider can actually serve, so the ones it cannot are refused rather than
 * substituted.
 *
 * This table exists because `engine` used to be a two-value union that every branch narrowed
 * with `?? "google"`. Widening it to include Yandex turns each of those into a silent lie: the
 * caller asks for Yandex, the provider scrapes Google, and the response is labelled with the
 * engine that was requested rather than the one that answered. Nothing downstream can tell.
 */
const PROVIDER_ENGINES: Record<string, SerpEngine[]> = {
  aparser: ["google"], // SE::Google; SE::Bing / SE::Yandex are phase 2 (needs their option ids)
  serper: ["google"],
  dataforseo: ["google", "bing"],
  scrapingrobot: ["google"],
  goanyapi: ["google"],
  // The only provider here with a Yandex SERP (its own lr/zone mapping lives in jsonseo.ts).
  jsonseo: ["google", "yandex", "bing"],
  // Aggregated web results. "google" means the configured Google-backed CSE + Bing set, not
  // google.com directly (that engine is blocked from this host); see searxng.ts.
  searxng: ["google", "bing"],
};

function unsupportedEngine(provider: string, engine: SerpEngine): string | null {
  const supported = PROVIDER_ENGINES[provider];
  if (!supported || supported.includes(engine)) return null;
  return `${provider} does not support engine "${engine}" (supported: ${supported.join(", ")}). ` +
    `Pick a provider that does in Settings → SEO Tools.`;
}

export interface SerpResultItem {
  position: number;
  url: string;
  title: string;
  snippet: string;
  domain: string;
  /** Source engine of this row, when the provider aggregates more than one. */
  engine?: string;
  /** Every engine that returned this URL (SearXNG merges duplicates). */
  engines?: string[];
  /** Relevance score as reported by the provider, when it reports one. */
  score?: number;
  /**
   * Strength of the ranking page, when the provider happens to know it.
   *
   * Optional because only GoAnyAPI returns it inline — Serper and DataForSEO give you the ten
   * URLs and nothing about them, so `serpAnalysis` has always had to buy these numbers
   * separately or go without. Present means measured; absent means this provider did not say,
   * which is not the same as zero.
   */
  domainRating?: number | null;
  traffic?: number | null;
}

export interface SerpResponse {
  engine: SerpEngine;
  provider: string;
  keyword: string;
  results: SerpResultItem[];
  // Extra SERP features useful for AI-visibility analysis
  peopleAlsoAsk?: string[];
  relatedSearches?: string[];
  /**
   * When the provider last refreshed this SERP, for the ones serving from a cache.
   *
   * Live scrapers leave it undefined. GoAnyAPI does not, and the gap is routinely days — which is
   * fine for "who competes here" and disqualifying for "where do I rank today". Callers that care
   * about freshness can now ask instead of assuming.
   */
  lastUpdate?: string;
  /** Engine-reported total, as text. Present only when the provider says it. */
  totalCount?: string;
  /** SERP features the provider reported, normalised ids: "paa" | "related" | "ads" | "video" | "local" | "images" | "news". */
  features?: string[];
  /** True when this answer came from the adapter cache rather than a fresh search. */
  cached?: boolean;
  /** End-to-end adapter time, including retries and merging. */
  tookMs?: number;
  /** Engines the adapter asked (SearXNG only). */
  engines?: string[];
  /** Engines that failed or were suspended while answering (SearXNG only). */
  unresponsiveEngines?: { engine: string; error: string }[];
  /** A-Parser only: positions left empty because the provider mis-resolved their link, with the title Google showed there. */
  repairedRows?: { position: number; title: string }[];
  /**
   * wave-nov N3: the SERP's map pack (the three businesses on the map), top three only.
   * Present ONLY on geolocated requests (`location` set) — calls without a location get the
   * same response they always did, byte for byte, because SERP Monitor and SEO Tools also call
   * `runSerp` and their snapshots must not grow new fields.
   */
  localPack?: LocalPackEntry[];
  /** true/false = the provider said pack / no pack; null/undefined = it does not say (A-Parser builds without a local block). */
  hasLocalPack?: boolean | null;
  error?: string;
  /**
   * Human-readable context for `error`, when the provider has any: what the answer contained and
   * what its own log said. `error` stays a bare code because callers compare it verbatim.
   */
  errorDetail?: string;
  /**
   * A later page failed, or came back empty without the provider saying the SERP had ended.
   * Absent when the query was filled or a page came back short of 10. Rank checks will not
   * treat an incomplete miss as "not found".
   */
  incomplete?: boolean;
}

function domainOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

// ─── Serper.dev ────────────────────────────────────────────────────────────────
// Docs: https://serper.dev — single POST, returns clean JSON. Cheap.

/** One organic row of Serper's answer (`organic`), plus the PAA/related blocks on page 1. */
interface SerperPageData {
  organic?: { link?: string; title?: string; snippet?: string }[];
  peopleAlsoAsk?: { question?: string }[];
  relatedSearches?: { query?: string }[];
  places?: unknown;
}

type SerperPageResult =
  | { ok: true; data: SerperPageData }
  | { ok: false; error: string };

/** Credit and auth failures Serper reports as these statuses, or as a message on any status. */
const SERPER_QUOTA_HTTP = new Set([400, 401, 402, 403, 429]);
const SERPER_CREDIT_RE =
  /not enough credits|insufficient credits|out of credits|no credits|credit limit|credits? exhausted|quota exceeded|payment required|exceeded your (?:quota|credits)/i;

function serperErrorText(status: number, raw: string): string {
  const compact = raw.replace(/\s+/g, " ").trim().slice(0, 180);
  // 400/401/402/403/429 are quota, auth, or payment — never an empty SERP to store as "not found".
  if (SERPER_CREDIT_RE.test(compact) || SERPER_QUOTA_HTTP.has(status)) {
    return `serper: ${compact || `quota_exhausted (${status})`}`;
  }
  return `serper ${status}: ${compact}`;
}

/** A 200 body that is really "out of credits" must not be read as zero organic results. */
function serperBodyError(data: unknown): string | null {
  if (!data || typeof data !== "object") return null;
  const o = data as Record<string, unknown>;
  const msg = [o.message, o.error, o.statusMessage]
    .filter((x): x is string => typeof x === "string")
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
  const code = Number(o.statusCode);
  if (SERPER_CREDIT_RE.test(msg) || (SERPER_QUOTA_HTTP.has(code) && msg)) {
    return `serper: ${msg.slice(0, 180)}`;
  }
  return null;
}

async function serperFetchPage(
  endpoint: string, apiKey: string, keyword: string,
  gl: string, hl: string, location: string | undefined, page: number,
): Promise<SerperPageResult> {
  const body: Record<string, unknown> = { q: keyword, gl, hl, num: 10, page };
  if (location) body.location = location;
  try {
    const { res, call } = await loggedFetch(endpoint, {
      method: "POST",
      headers: { "X-API-KEY": apiKey, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20000),
    }, { provider: "serper" });
    if (!res.ok) {
      const error = serperErrorText(res.status, await res.text());
      call.finish({ error });
      return { ok: false, error };
    }
    const data = await res.json();
    const bodyError = serperBodyError(data);
    if (bodyError) {
      call.finish({ error: bodyError, responseBody: data });
      return { ok: false, error: bodyError };
    }
    call.finish({ responseBody: data });
    return { ok: true, data };
  } catch (e) {
    return { ok: false, error: `сеть Serper: ${(e as { cause?: { code?: string; message?: string } })?.cause?.code || (e as Error)?.message || "fetch failed"}` };
  }
}

async function serperSearch(
  apiKey: string,
  keyword: string,
  opts: SerpOptions,
): Promise<SerpResponse> {
  // Google only. `runSerp` refuses the other engines for this provider before we get here, so
  // there is no fallback to write and none should be added: an endpoint that answers with
  // Google results while the response says "bing" is worse than an error.
  const engine: SerpEngine = "google";
  const endpoint = "https://google.serper.dev/search";

  // Serper returns one Google page (~10 organic) per call and does NOT expand via `num`.
  // To honour Top N > 10 we paginate with the `page` param and merge (dedupe by URL).
  // Pages are fetched IN PARALLEL (not sequentially) — a cold-start rank-tracker scan
  // (num=50 → 5 pages) used to mean 5 sequential round trips (~5-15s) per keyword; for a
  // bulk import of dozens of new keywords that added up to a very long, "stuck"-looking wait.
  const want = opts.num || 10;
  const pages = Math.min(5, Math.max(1, Math.ceil(want / 10)));

  const settled = await Promise.all(
    Array.from({ length: pages }, (_, i) =>
      serperFetchPage(endpoint, apiKey, keyword, opts.gl || "us", opts.hl || defaultLanguageFor(opts.gl || "us"), opts.location, i + 1)),
  );

  const page1 = settled[0];
  if (!page1.ok) return { engine, provider: "serper", keyword, results: [], error: page1.error };

  // Zero organics on page 1 is a failed lookup (blocked, empty, or a credit body we did not
  // recognise), not "the domain ranks nowhere". Callers compare `error` and keep the old rank.
  const page1Organic: SerperPageData["organic"] = Array.isArray(page1.data?.organic) ? page1.data.organic : [];
  if (page1Organic.length === 0) {
    return { engine, provider: "serper", keyword, results: [], error: "serper: empty_serp" };
  }

  const seen = new Set<string>();
  const results: SerpResultItem[] = [];
  const paa: string[] = ((page1.data.peopleAlsoAsk ?? []).map((p) => p.question).filter(Boolean)) as string[];
  const related: string[] = ((page1.data.relatedSearches ?? []).map((p) => p.query).filter(Boolean)) as string[];

  // A failed later page used to `break` and return the prefix as a finished SERP. A rank check
  // then treated "not in these ten" as "not in the top 50". `incomplete` keeps that from sticking.
  let incomplete = false;
  for (const s of settled) {
    if (!s.ok) { incomplete = true; break; }
    const organic = s.data.organic ?? [];
    for (const r of organic) {
      if (!r.link || seen.has(r.link)) continue;
      seen.add(r.link);
      results.push({ position: results.length + 1, url: r.link, title: r.title ?? "", snippet: r.snippet ?? "", domain: domainOf(r.link ?? "") });
    }
    if (organic.length < 10) break;     // Google had no further pages for this query
    if (results.length >= want) break;
  }

  // wave-nov N3: the map pack rides on page 1 of the answer. Read ONLY on geolocated queries,
  // so a country-level call returns exactly the response it did before this field existed.
  const local = opts.location
    ? {
        localPack: parseSerperPlaces(page1.data.places),
        // Serper parses the whole SERP and omits `places` when there is no pack, so its
        // absence is an answer ("no pack"), not a shrug.
        hasLocalPack: Array.isArray(page1.data.places) && page1.data.places.length > 0,
      }
    : {};

  return {
    engine, provider: "serper", keyword, results: results.slice(0, want),
    peopleAlsoAsk: paa, relatedSearches: related,
    ...(incomplete ? { incomplete: true } : {}),
    ...local,
  };
}

// ─── DataForSEO ──────────────────────────────────────────────────────────────
// Country (gl) → DataForSEO location_code (country-level). Free-text location_name is
// error-prone, so we use codes. Fallback = United States (2840).
export const DFS_LOC: Record<string, number> = {
  us: 2840, gb: 2826, ca: 2124, au: 2036, nz: 2554, ie: 2372,
  de: 2276, fr: 2250, nl: 2528, be: 2056, ch: 2756, at: 2040,
  se: 2752, no: 2578, dk: 2208, fi: 2246, it: 2380, es: 2724, pt: 2620,
  gr: 2300, cy: 2196, pl: 2616, cz: 2203, sk: 2703, hu: 2348, ro: 2642, bg: 2100,
  hr: 2191, rs: 2688, ua: 2804, ru: 2643, tr: 2792, sg: 2702, hk: 2344, jp: 2392,
  kr: 2410, il: 2376, ae: 2784, sa: 2682, in: 2356, id: 2360, my: 2458, th: 2764,
  vn: 2704, ph: 2608, br: 2076, mx: 2484, ar: 2032, cl: 2152, co: 2170, za: 2710,
  eg: 2818, ma: 2504, ng: 2566, ge: 2268, kz: 2398, az: 2031, am: 2051,
  // Western Balkans — kept in step with DEMAND_LOC in `demand.ts`, which is the table that
  // decides whether a market can be researched at all. A country present there and absent here
  // would mean "we can price this keyword but not see its SERP", which is never intended.
  ba: 2070, me: 2499, mk: 2807, al: 2008, si: 2705,
};

/**
 * What DataForSEO says the request cost, in dollars.
 *
 * The envelope carries `cost` as the total charged for the tasks in it, which is the only
 * cost figure in this file that comes from a provider rather than from arithmetic. Anything
 * that is not a finite number is null: a missing field is not a free request, it is a
 * request whose price we were not told.
 */
export function dfsCostUsd(data: { cost?: unknown } | null | undefined): number | null {
  const n = Number(data?.cost);
  return Number.isFinite(n) ? n : null;
}

// Docs: https://docs.dataforseo.com — SERP API (Live Advanced). Auth: HTTP Basic.
// Credential field accepts EITHER "login:password" OR the ready Base64 token from the dashboard.

/**
 * One element of a DataForSEO SERP `items` array: organic rows, feature blocks
 * (people_also_ask / related_searches / local_pack) all share this envelope and are told
 * apart by `type`. `items` rides only on feature blocks, and its element shape depends on
 * the feature: PAA rows carry `title`, related searches are plain strings.
 */
interface DfsSerpItem {
  type?: string;
  rank_absolute?: number;
  rank_group?: number;
  url?: string;
  title?: string;
  description?: string;
  items?: unknown[];
}

async function dataForSeoSearch(
  credential: string,
  keyword: string,
  opts: SerpOptions,
): Promise<SerpResponse> {
  const engine: SerpEngine = opts.engine === "bing" ? "bing" : "google";
  const path = engine === "bing"
    ? "https://api.dataforseo.com/v3/serp/bing/organic/live/advanced"
    : "https://api.dataforseo.com/v3/serp/google/organic/live/advanced";

  // "login:password" → base64; an already-base64 token → use as-is.
  const cred = (credential || "").trim();
  const auth = cred.includes(":") ? Buffer.from(cred).toString("base64") : cred;

  // wave-nov N3: a geolocated query replaces location_code with location_name /
  // location_coordinate (the API refuses a task carrying both). An unrecognised name comes
  // back as an error naming the location — that surfaces as `location_unknown`, never as an
  // empty SERP that would read as "ranked nowhere".
  const task: Record<string, unknown> = {
    keyword,
    language_code: opts.hl || defaultLanguageFor(opts.gl || "us"),
    depth: opts.num || 10,
  };
  if (opts.location) Object.assign(task, dfsLocationParams(opts.location));
  else task.location_code = DFS_LOC[(opts.gl || "us").toLowerCase()] ?? 2840;

  let res: Response;
  let call: CallHandle;
  try {
    ({ res, call } = await loggedFetch(path, {
      method: "POST",
      headers: { Authorization: `Basic ${auth}`, "Content-Type": "application/json" },
      body: JSON.stringify([task]),
      signal: AbortSignal.timeout(45000),
    }, { provider: "dataforseo" }));
  } catch (e) {
    return { engine, provider: "dataforseo", keyword, results: [], error: `сеть DataForSEO: ${(e as { cause?: { code?: string; message?: string } })?.cause?.code || (e as { cause?: { code?: string; message?: string } })?.cause?.message || (e as Error)?.message || "fetch failed"}` };
  }
  if (!res.ok) {
    const error = `dataforseo ${res.status}: ${(await res.text()).slice(0, 200)}`;
    call.finish({ error });
    return { engine, provider: "dataforseo", keyword, results: [], error };
  }
  const data = await res.json();
  // The one provider in this file that states what the request cost, in dollars, in the
  // response itself. Read, never computed — an absent or non-finite `cost` stays null.
  const costUsd = dfsCostUsd(data);
  // An error whose own message names the location is a location the API could not resolve —
  // report it as the code the tracker and the UI know, with the API's wording as detail.
  const locationUnknown = (msg: unknown): string | null =>
    /location/i.test(String(msg ?? "")) ? "location_unknown" : null;
  if (data?.status_code && data.status_code !== 20000) {
    const locErr = locationUnknown(data.status_message);
    const error = locErr ?? `dataforseo ${data.status_code}: ${data.status_message}`;
    call.finish({ error, costUsd, responseBody: data });
    return { engine, provider: "dataforseo", keyword, results: [], error, ...(locErr ? { errorDetail: `dataforseo ${data.status_code}: ${data.status_message}` } : {}) };
  }
  const taskObj = data?.tasks?.[0];
  if (taskObj?.status_code && taskObj.status_code !== 20000) {
    const locErr = locationUnknown(taskObj.status_message);
    const error = locErr ?? `dataforseo task ${taskObj.status_code}: ${taskObj.status_message}`;
    call.finish({ error, costUsd, responseBody: data });
    return { engine, provider: "dataforseo", keyword, results: [], error, ...(locErr ? { errorDetail: `dataforseo task ${taskObj.status_code}: ${taskObj.status_message}` } : {}) };
  }
  call.finish({ costUsd, responseBody: data });
  const items: DfsSerpItem[] = taskObj?.result?.[0]?.items ?? [];
  const organic = items.filter((it) => it.type === "organic");
  const results: SerpResultItem[] = organic.slice(0, opts.num || 10).map((r, i) => ({
    position: r.rank_absolute ?? r.rank_group ?? i + 1,
    url: r.url as string,
    title: r.title ?? "",
    snippet: r.description ?? "",
    domain: domainOf(r.url ?? ""),
  }));
  const paa: string[] = (items.filter((it) => it.type === "people_also_ask")
    .flatMap((it) => (it.items ?? []).map((q) => (q as { title?: string }).title)).filter(Boolean)) as string[];
  const related: string[] = items.filter((it) => it.type === "related_searches")
    .flatMap((it) => (it.items ?? []) as string[]).filter(Boolean);
  // wave-nov N3, geolocated queries only: items of type "local_pack" are the map pack, one
  // item per business. DataForSEO parses every SERP feature, so "no such item" = no pack.
  const local = opts.location
    ? (() => {
        const localPack = parseDfsLocalPack(items);
        return { localPack, hasLocalPack: localPack.length > 0 || items.some((it) => it?.type === "local_pack") };
      })()
    : {};
  return { engine, provider: "dataforseo", keyword, results, peopleAlsoAsk: paa, relatedSearches: related, ...local };
}

// ─── ScrapingRobot (a Rayobyte product) ──────────────────────────────────────
// Metered per successful request — about $0.0009, see SERP_QUERY_COST_USD. There is
// no standing free allowance of 5000 scrapes/month; that figure is old SerpBear
// marketing and is not what this integration receives. A zero-credit, blocked, or
// captcha answer is an error (`scrapingrobot: empty_serp`), never an empty success.
// Primary path: structured GoogleScraper. The HTML regex fallback is accepted only
// when it parses at least HEALTHY_SERP_RESULTS organic results.

function decodeEntities(s: string): string {
  return s
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, " ");
}

function stripTags(s: string): string {
  return decodeEntities(s.replace(/<[^>]*>/g, "")).trim();
}

const GOOGLE_INTERNAL = /(^|\.)google\.[a-z.]+$|(^|\.)(gstatic|googleusercontent|youtube)\.com$/;

// Extract organic results from a Google SERP HTML page (both classic non-JS layout
// with /url?q= anchors and the h3-inside-anchor desktop layout).
export function parseGoogleHtml(html: string): { url: string; title: string }[] {
  const out: { url: string; title: string }[] = [];
  const seen = new Set<string>();
  const push = (url: string, title: string) => {
    try {
      const u = new URL(url);
      const host = u.hostname.replace(/^www\./, "");
      if (GOOGLE_INTERNAL.test(host)) return;
      if (seen.has(u.origin + u.pathname)) return;
      seen.add(u.origin + u.pathname);
      out.push({ url, title });
    } catch { /* skip malformed */ }
  };

  // Layout A: <a href="https://..."> … <h3>Title</h3>
  const reH3 = /<a[^>]+href="(https?:\/\/[^"]+)"[^>]*>[\s\S]{0,400}?<h3[^>]*>([\s\S]*?)<\/h3>/g;
  let m: RegExpExecArray | null;
  while ((m = reH3.exec(html)) !== null) push(decodeEntities(m[1]), stripTags(m[2]));

  // Layout B (non-JS): <a href="/url?q=https://...&sa=...">Title</a>
  const reQ = /<a[^>]+href="\/url\?q=(https?:\/\/[^"&]+)[^"]*"[^>]*>([\s\S]*?)<\/a>/g;
  while ((m = reQ.exec(html)) !== null) {
    const title = stripTags(m[2]);
    if (title.length < 3) continue;
    push(decodeURIComponent(decodeEntities(m[1])), title);
  }
  return out;
}

// Endpoint from the Rayobyte dashboard (ScrapingRobot is a Rayobyte product);
// the legacy api.scrapingrobot.com host points to the same service.
const SR_ENDPOINT = "https://api.scraping.rayobyte.com/";

// Primary path: the structured Google SERP module ("GoogleScraper") — returns parsed
// organicResults / relatedQueries / peopleAlsoAsk. One page (~10 organic) per credit.

/** ScrapingRobot envelope: `result` is the module payload — structured for GoogleScraper, raw HTML (string or `{ html }`) for HtmlRequestScraper. */
interface SrEnvelope {
  status?: string;
  error?: string;
  result?: { html?: string } | string;
}

/** The GoogleScraper module's `result` payload. */
interface SrModuleResults {
  organicResults?: { url?: string; title?: string; description?: string }[];
  peopleAlsoAsk?: { question?: string }[];
  relatedQueries?: { title?: string }[];
  hasNextPage?: boolean;
}

async function scrapingRobotModulePage(
  apiKey: string, keyword: string, gl: string, hl: string, page: number,
): Promise<{ ok: boolean; results?: SrModuleResults; error?: string }> {
  let res: Response;
  let call: CallHandle;
  try {
    ({ res, call } = await loggedFetch(`${SR_ENDPOINT}?token=${encodeURIComponent(apiKey)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        url: "https://www.google.com",
        module: "GoogleScraper",
        params: { query: keyword, countryCode: gl, languageCode: hl, ...(page > 1 ? { page } : {}) },
      }),
      signal: AbortSignal.timeout(120000), // SR recommends a 2-minute timeout (it retries internally)
    }, { provider: "scrapingrobot" }));
  } catch (e) {
    return { ok: false, error: `сеть ScrapingRobot: ${(e as { cause?: { code?: string; message?: string } })?.cause?.code || (e as Error)?.message || "fetch failed"}` };
  }
  let data: SrEnvelope;
  try { data = await res.json(); } catch {
    const error = `scrapingrobot: non-JSON response (${res.status})`;
    call.finish({ error });
    return { ok: false, error };
  }
  if (!res.ok || String(data?.status).toUpperCase() !== "SUCCESS") {
    const error = `scrapingrobot: ${data?.error || data?.status || res.status}`;
    call.finish({ error, responseBody: data });
    return { ok: false, error };
  }
  call.finish({ responseBody: data });
  return { ok: true, results: data.result as SrModuleResults };
}

// Fallback path: plain HTML scrape of a Google SERP page + tolerant regex parsing
// (the approach SerpBear uses).
async function scrapingRobotHtmlPage(
  apiKey: string, keyword: string, gl: string, hl: string, start: number,
): Promise<{ ok: boolean; items?: { url: string; title: string }[]; error?: string }> {
  const gUrl = `https://www.google.com/search?q=${encodeURIComponent(keyword)}&hl=${hl}&gl=${gl}&num=10${start > 0 ? `&start=${start}` : ""}`;
  let res: Response;
  let call: CallHandle;
  try {
    ({ res, call } = await loggedFetch(`${SR_ENDPOINT}?token=${encodeURIComponent(apiKey)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        url: gUrl,
        module: "HtmlRequestScraper",
        params: { proxyCountry: gl.toUpperCase() },
      }),
      signal: AbortSignal.timeout(120000),
    }, { provider: "scrapingrobot" }));
  } catch (e) {
    return { ok: false, error: `сеть ScrapingRobot: ${(e as { cause?: { code?: string; message?: string } })?.cause?.code || (e as Error)?.message || "fetch failed"}` };
  }
  let data: SrEnvelope;
  try { data = await res.json(); } catch {
    const error = `scrapingrobot: non-JSON response (${res.status})`;
    call.finish({ error });
    return { ok: false, error };
  }
  if (!res.ok || String(data?.status).toUpperCase() !== "SUCCESS") {
    const error = `scrapingrobot: ${data?.error || data?.status || res.status}`;
    call.finish({ error, responseBody: data });
    return { ok: false, error };
  }
  call.finish({ responseBody: data });
  const html = typeof data?.result === "string" ? data.result : (data?.result?.html ?? "");
  return { ok: true, items: parseGoogleHtml(html) };
}

async function scrapingRobotSearch(
  apiKey: string,
  keyword: string,
  opts: SerpOptions,
): Promise<SerpResponse> {
  const engine: SerpEngine = "google"; // ScrapingRobot path supports Google only
  const gl = (opts.gl || "us").toLowerCase();
  const hl = opts.hl || defaultLanguageFor(gl);
  const want = opts.num || 10;
  const pages = Math.min(5, Math.max(1, Math.ceil(want / 10)));
  const results: SerpResultItem[] = [];
  const seen = new Set<string>();
  let paa: string[] = [];
  let related: string[] = [];

  const push = (url: string, title: string, snippet = "") => {
    if (!url || seen.has(url)) return;
    seen.add(url);
    results.push({ position: results.length + 1, url, title, snippet, domain: domainOf(url) });
  };

  // ── Try the structured GoogleScraper module first ─────────────────────────────
  let moduleWorks = true;
  let incomplete = false;
  for (let page = 1; page <= pages; page++) {
    const r = await scrapingRobotModulePage(apiKey, keyword, gl, hl, page);
    if (!r.ok) {
      if (page === 1) { moduleWorks = false; break; } // fall back to HTML mode below
      incomplete = true;
      break;
    }
    const organic = r.results?.organicResults ?? [];
    // Page 1 with nothing organic is a blocked or empty answer, not a miss. Do not fall
    // through to the HTML parser: a SUCCESS envelope with zero rows is the same lie.
    if (page === 1 && organic.length === 0) {
      return { engine, provider: "scrapingrobot", keyword, results: [], error: "scrapingrobot: empty_serp" };
    }
    for (const o of organic) push(o.url ?? "", o.title ?? "", o.description ?? "");
    if (page === 1) {
      paa = ((r.results?.peopleAlsoAsk ?? []).map((p) => p.question).filter(Boolean)) as string[];
      related = ((r.results?.relatedQueries ?? []).map((q) => q.title).filter(Boolean)) as string[];
    }
    if (results.length >= want) break;
    if (r.results?.hasNextPage === false) break;
    if (organic.length === 0) { incomplete = true; break; }
    if (organic.length < 10) break;
  }
  if (moduleWorks) {
    return {
      engine, provider: "scrapingrobot", keyword, results: results.slice(0, want),
      peopleAlsoAsk: paa, relatedSearches: related,
      ...(incomplete ? { incomplete: true } : {}),
    };
  }

  // ── Fallback: HTML scrape + regex parsing ─────────────────────────────────────
  // Only when GoogleScraper itself failed (503 and the like). A captcha or consent page
  // parses to a handful of links and used to return ok:true, results:[]. Accept the page
  // only when the parse looks like a real SERP.
  for (let page = 0; page < pages; page++) {
    const r = await scrapingRobotHtmlPage(apiKey, keyword, gl, hl, page * 10);
    if (!r.ok) {
      if (page === 0) return { engine, provider: "scrapingrobot", keyword, results: [], error: r.error };
      incomplete = true;
      break;
    }
    const items = r.items ?? [];
    if (page === 0 && items.length < HEALTHY_SERP_RESULTS) {
      return { engine, provider: "scrapingrobot", keyword, results: [], error: "scrapingrobot: empty_serp" };
    }
    if (items.length === 0) { incomplete = true; break; }
    for (const it of items) push(it.url, it.title);
    if (items.length < 10) break;
    if (results.length >= want) break;
  }
  if (results.length === 0) {
    return { engine, provider: "scrapingrobot", keyword, results: [], error: "scrapingrobot: empty_serp" };
  }
  return {
    engine, provider: "scrapingrobot", keyword, results: results.slice(0, want),
    ...(incomplete ? { incomplete: true } : {}),
  };
}

// ─── GoAnyAPI ─────────────────────────────────────────────────────────────────
// Cached Google SERPs with Ahrefs-style strength metrics attached to every result. Two
// parameters only (`keyword`, `country`) — no language, no depth, no device — so `hl` and
// `num` are accepted and ignored rather than silently changing the answer. `location` is the
// exception (wave-nov N3): `runSerp` refuses it outright, because a cached country SERP
// returned as a city position is not a degraded answer, it is a wrong one.

async function goAnySearch(
  apiKey: string,
  keyword: string,
  opts: SerpOptions,
): Promise<SerpResponse> {
  const engine: SerpEngine = "google"; // Google only; there is no Bing endpoint here.
  const r = await goanySerp(apiKey, keyword, (opts.gl || "us").toLowerCase());
  if (!r.data) {
    return { engine, provider: "goanyapi", keyword, results: [], error: r.error ?? "goanyapi: no data" };
  }

  const want = opts.num || 10;
  const results: SerpResultItem[] = [];
  const paa: string[] = [];

  for (const row of r.data.rows) {
    // "questions" is this provider's People-Also-Ask block, and it arrives inside the same array
    // as the organic rows rather than in a sibling field.
    if (row.type === "questions") {
      for (const q of row.questions ?? []) if (q?.title) paa.push(q.title);
      continue;
    }
    if (row.type !== "organic" || !row.url) continue;
    results.push({
      // Their `position` is the absolute rank, counting SERP features — the same convention as
      // the DataForSEO branch above, so the two structured providers stay comparable.
      position: row.position ?? results.length + 1,
      url: row.url,
      title: row.title ?? "",
      // No snippet in this response. Empty string rather than a fabricated one: `serpAnalysis`
      // treats a missing snippet as missing, and inventing text from the title would be worse
      // than saying nothing.
      snippet: "",
      domain: domainOf(row.url),
      domainRating: row.metrics?.domainRating ?? null,
      traffic: row.metrics?.traffic ?? null,
    });
  }

  return {
    engine, provider: "goanyapi", keyword,
    results: results.slice(0, want),
    peopleAlsoAsk: paa,
    ...(r.data.lastUpdate ? { lastUpdate: r.data.lastUpdate } : {}),
  };
}

/**
 * Providers whose host the user supplies rather than this module hardcoding it.
 *
 * The guard it feeds is about the credential being incomplete: a self-hosted provider needs a
 * host as well as a secret, and a half-filled connection would otherwise fail later with a
 * network error about an address nobody configured. A-Parser is its only member today.
 */
const SELF_HOSTED_PROVIDERS = new Set<string>(["aparser"]);

// ─── A-Parser (self-hosted) ─────────────────────────────────────────────────
// The user's own SE::Google through the shared transport: no per-request cost, their proxies,
// their thread limits. The mapping layer lives in aparserSerp.ts (pure, fixture-tested); this
// owns only credential resolution, the call and the error pass-through.
//
// Failure codes here are part of the SERP Monitor contract: `classifySnapshot` compares
// `SerpResponse.error` verbatim against its problem list, so a `parserResultProblem` code
// reaches the caller EXACTLY as the transport produced it — no prefix, no wrapping.

const APARSER_SERP_TIMEOUT_MS = 180_000; // ten pages outrun two minutes on slow proxies

/**
 * The SE::Google preset's own option id for geo-targeting a query (verified on a live
 * instance during SERP Monitor's history — the same class of undocumented id as `gl`/`hl`
 * above, which is why it is named here and not guessed at the call site).
 */
const APARSER_LOCAL_OPTION_ID = "location";

async function aparserSearch(
  password: string,
  keyword: string,
  opts: SerpOptions,
): Promise<SerpResponse> {
  const engine: SerpEngine = "google";
  const base = resolveBaseUrl(opts.baseUrl);
  // resolveBaseUrl, not normaliseBaseUrl: the env pair outranks a settings URL for exactly the
  // SSRF reason the transport documents — this provider must not be the one surface that quietly
  // opts out of that rule. A malformed URL surfaces as a code, same family as the emptiness ones.
  if ("problem" in base) {
    return { engine, provider: "aparser", keyword, results: [], error: `aparser_${base.problem}` };
  }

  const want = opts.num || 10;
  const gl = (opts.gl || "us").toLowerCase();
  const hl = opts.hl || defaultLanguageFor(gl);
  const loc = String(opts.location ?? "").trim();
  const creds: AparserCreds = {
    baseUrl: base.url,
    password,
    configPreset: opts.configPreset || undefined,
  };
  const options = aparserSerpOptions({ depth: want, gl, hl });
  // wave-nov N3: the geo is the load-bearing parameter of a local check, so it rides with the
  // depth override — and the degraded retry below keeps it, dropping only gl/hl.
  if (loc) options.push({ type: "override", id: APARSER_LOCAL_OPTION_ID, value: loc });
  const parserPreset = (opts.aparserPreset || "").trim() || "default";

  let r = await aparserOneRequest(creds, APARSER_SERP_PARSERS.google, keyword, options, { preset: parserPreset, timeoutMs: APARSER_SERP_TIMEOUT_MS, doLog: true });
  if (!r.data && /option|override|unknown/i.test(r.error ?? "")) {
    // The instance refused an override — an option id this build does not have. A preset that
    // already carries the right country/language is still a workable setup, so retry with the
    // depth override alone rather than failing every keyword at once; the same trade the GEO
    // A-Parser engine makes. (Depth lost too would shorten snapshots silently, which is why it
    // is retried with, not without.) A LOCAL query keeps its location in the retry: dropping
    // the geo would answer a different question and store it under the local keyword.
    const keep = loc
      ? [APARSER_SERP_OPTION_IDS.pagecount, APARSER_LOCAL_OPTION_ID]
      : [APARSER_SERP_OPTION_IDS.pagecount];
    r = await aparserOneRequest(creds, APARSER_SERP_PARSERS.google, keyword,
      options.filter((o) => keep.includes(o.id)), { preset: parserPreset, timeoutMs: APARSER_SERP_TIMEOUT_MS, doLog: true });
  }
  if (!r.data) {
    return { engine, provider: "aparser", keyword, results: [], error: r.error ?? "aparser_failed" };
  }

  const row = Array.isArray(r.data.results) ? r.data.results[0] : null;
  const mapped = mapAparserSerp(row, want);
  if (mapped.problem) {
    // Exactly the code — see the contract note above. The context rides separately.
    return {
      engine, provider: "aparser", keyword, results: [], error: mapped.problem,
      errorDetail: `${mapped.problem}${mapped.problemDetail ? ` (${mapped.problemDetail})` : ""} · ${describeAparserRow(Array.isArray(r.data.results) ? row : r.data.results, r.data.logs)}`,
    };
  }
  // wave-nov N3: read the pack ONLY on geolocated queries, and only if the row carries a local
  // block at all — the live-probe fixtures have none, so on the builds we know the honest
  // answer is "provider does not say" (hasLocalPack: null), never a guessed empty pack.
  const local = loc ? parseAparserLocal(row) : null;
  return {
    engine,
    provider: "aparser",
    keyword,
    results: mapped.results,
    ...(mapped.totalCount !== "" ? { totalCount: mapped.totalCount } : {}),
    ...(mapped.features.length ? { features: mapped.features } : {}),
    ...(mapped.repaired?.length ? { repairedRows: mapped.repaired } : {}),
    ...(local ? { hasLocalPack: local.hasPack, ...(local.pack.length ? { localPack: local.pack } : {}) } : {}),
  };
}

export async function runSerp(
  provider: string,
  apiKey: string,
  keyword: string,
  opts: SerpOptions = {},
): Promise<SerpResponse> {
  const engine: SerpEngine = opts.engine ?? "google";
  if (!apiKey && serpProviderNeedsKey(provider)) {
    return { engine, provider, keyword, results: [], error: "no_serp_key" };
  }
  // A self-hosted provider needs a host as well as a secret, and "no_serp_key" would send the
  // user to the wrong field. Providers with a fixed host never reach this branch.
  if (SELF_HOSTED_PROVIDERS.has(provider) && !String(opts.baseUrl ?? "").trim()) {
    return { engine, provider, keyword, results: [], error: "no_serp_base_url" };
  }
  const engineProblem = unsupportedEngine(provider, engine);
  if (engineProblem) {
    return { engine, provider, keyword, results: [], error: engineProblem };
  }
  // wave-nov N3: a provider with no location parameter would answer a geolocated query at
  // country level, and that answer would be stored under a city keyword — a wrong position
  // the history keeps. Refused before any request; the tracker and its UI know this code.
  if (opts.location && !supportsLocation(provider)) {
    return {
      engine, provider, keyword, results: [], error: "location_unsupported",
      errorDetail: `${provider} takes no location parameter, so it cannot answer a city-level query. Pick Serper, DataForSEO or A-Parser in Settings → SEO Tools.`,
    };
  }
  try {
    if (provider === SEARXNG_PROVIDER_ID) return await searxngSearch(apiKey, keyword, opts);
    if (provider === "aparser") return await aparserSearch(apiKey, keyword, opts);
    if (provider === "dataforseo") return await dataForSeoSearch(apiKey, keyword, opts);
    if (provider === "scrapingrobot") return await scrapingRobotSearch(apiKey, keyword, opts);
    if (provider === "goanyapi") return await goAnySearch(apiKey, keyword, opts);
    if (provider === JSONSEO_PROVIDER_ID) return await jsonseoSearch(apiKey, keyword, opts);
    if (provider === "serper" || !provider) return await serperSearch(apiKey, keyword, opts);
    // An id with no branch used to fall through to Serper, which meant posting another
    // provider's credential to Serper's endpoint and reporting whatever came back as that
    // provider's answer. The guard stays even though every configured id now has a branch:
    // the fallback is exactly how a typo'd provider id turns into silently wrong results.
    return { engine, provider, keyword, results: [], error: `unknown SERP provider "${provider}"` };
  } catch (e) {
    return { engine, provider, keyword, results: [], error: String((e as Error)?.message ?? e) };
  }
}

// ─── Cheap URL classifier (heuristics) ──────────────────────────────────────────
export type SiteType = "monobrand" | "aggregator" | "forum_ugc" | "editorial" | "official_store";
export type SerpIntent = "buy" | "info" | "review" | "listicle" | "use_case";

const AGGREGATOR_DOMAINS = ["rome2rio", "getyourguide", "tripadvisor", "booking", "expedia", "kayak", "holidaytaxis", "viator", "skyscanner", "yelp", "trustpilot",
  "amazon", "ebay", "aliexpress", "walmart", "skroutz", "ubuy", "etsy", "bestbuy", "newegg", "idealo", "pricerunner", "google.com/shopping"];
const FORUM_DOMAINS = ["reddit", "quora", "facebook", "stackexchange", "stackoverflow", "tripadvisor"];
const STORE_SIGNALS = ["/store", "/shop", "/buy", "/eshop", "/product", "/products", "/cart", "/checkout", "/p/", "official", "online-store"];

export function heuristicSiteType(domain: string, url?: string, title?: string): SiteType | null {
  const d = domain.toLowerCase();
  const hay = `${url || ""} ${title || ""}`.toLowerCase();
  if (FORUM_DOMAINS.some((x) => d.includes(x))) return "forum_ugc";
  if (AGGREGATOR_DOMAINS.some((x) => d.includes(x))) return "aggregator";
  // Official brand store: store-like URL/title on a non-marketplace domain.
  if (STORE_SIGNALS.some((x) => hay.includes(x))) return "official_store";
  return null; // unknown → let LLM decide, or default editorial
}

// Page intent from URL/title signals: review / listicle (top-N roundup) / buy / use_case / info.
export function heuristicIntent(url?: string, title?: string): SerpIntent {
  const hay = `${url || ""} ${title || ""}`.toLowerCase();
  if (/\b(review|reviews|rating|ratings|обзор|огляд|отзыв|відгук)\b|\/review/.test(hay)) return "review";
  if (/\btop[\s-]?\d+|\b\d+\s+(best|top)\b|\bbest\b.+\b(sites?|casinos?|apps?|tools?|services?|platforms?|bookmakers?|brokers?|hosts?)\b|\branking(s)?\b|\bлучшие\b|\bнайкращі\b/.test(hay)) return "listicle";
  if (/\b(buy|shop|store|price|cost|order|cart|checkout|eshop|deal|discount|coupon|for sale|product)\b|\/p\/|\/product/.test(hay)) return "buy";
  if (/\bhow to\b|\bguide\b|\btutorial\b|\bкак\b|\bяк\b|\bчто такое\b|\bщо таке\b/.test(hay)) return "info";
  return "use_case";
}
