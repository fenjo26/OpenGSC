// jsonseo.ru — live SERP API for Google, Yandex and Bing (https://jsonseo.ru/docs).
//
// One GET per keyword: `pages` asks for up to 20 result pages at once and the provider bills
// only the pages it actually fetched (0.01 ₽ each). The JSON endpoints are used, not the
// XMLRiver-compatible /xml ones: the JSON answer says when the SERP ended (`exhausted`), which
// is what lets a short answer be told apart from a truncated one.
//
// Two defaults of this API differ from every other provider here and are overridden on every
// request rather than inherited:
//   - `device` defaults to MOBILE. Every other provider (and every stored rank history) is
//     desktop, so a silent mobile default would shift positions without anything saying so.
//   - the key may ride in the query string. It rides in the Authorization header instead,
//     because the endpoint URL is what the provider log stores.

import { loggedFetch } from "@/lib/providerLog/log";
import type { SerpEngine, SerpOptions, SerpResponse, SerpResultItem } from "./serp";
import { defaultLanguageFor } from "./regions";
import { HEALTHY_SERP_RESULTS } from "@/lib/rankFallback";

export const JSONSEO_PROVIDER_ID = "jsonseo";
const BASE = "https://jsonseo.ru/api";
const MAX_PAGES = 20;
/** Ten pages are fetched sequentially on their side; observed ~1.5 s per page. */
const TIMEOUT_MS = 120_000;

/**
 * Yandex region ids (lr) and search zones for the countries Yandex serves. Country-level ids,
 * not Moscow: the API's own default is lr=213 (Moscow), and a Moscow SERP stored as "Russia"
 * would be a quieter version of the city-for-country mistake `location_unsupported` exists for.
 */
const YANDEX_COUNTRY: Record<string, { lr: number; zone: string }> = {
  ru: { lr: 225, zone: "ru" },
  by: { lr: 149, zone: "by" },
  kz: { lr: 159, zone: "kz" },
  ua: { lr: 187, zone: "ru" },
  uz: { lr: 171, zone: "uz" },
  tr: { lr: 983, zone: "com.tr" },
};

export function jsonseoEngines(): SerpEngine[] {
  return ["google", "yandex", "bing"];
}

/** Query parameters for one request. Pure, so the mapping is testable without the network. */
export function jsonseoParams(engine: SerpEngine, keyword: string, opts: SerpOptions): URLSearchParams | { error: string } {
  const want = Math.max(1, opts.num || 10);
  const pages = Math.min(MAX_PAGES, Math.ceil(want / 10));
  const gl = (opts.gl || (engine === "yandex" ? "ru" : "us")).toLowerCase();
  const hl = opts.hl || defaultLanguageFor(gl);
  const p = new URLSearchParams({ text: keyword, pages: String(pages), device: "desktop" });
  if (engine === "google") {
    p.set("gl", gl);
    p.set("hl", hl);
  } else if (engine === "yandex") {
    const c = YANDEX_COUNTRY[gl];
    if (!c) return { error: `jsonseo: Yandex does not serve country "${gl}" (supported: ${Object.keys(YANDEX_COUNTRY).join(", ")})` };
    p.set("lr", String(c.lr));
    p.set("zone", c.zone);
  } else {
    p.set("mkt", `${hl.split("-")[0]}-${gl.toUpperCase()}`);
  }
  return p;
}

/** Google's per-click merchant token changes on every fetch; the same page must keep one URL. */
export function cleanSerpUrl(raw: string): string {
  try {
    const u = new URL(raw);
    if (!u.searchParams.has("srsltid")) return raw;
    u.searchParams.delete("srsltid");
    return u.toString();
  } catch {
    return raw;
  }
}

export interface JsonseoAnswer {
  pages?: number;
  exhausted?: boolean;
  /** no_results | no_next_link | next_unresolvable — the last one is a failure, not an end. */
  exhausted_reason?: string;
  found?: number | null;
  found_human?: string;
  results?: { url?: string; domain?: string; title?: string; passage?: string }[];
}

/** Map one JSON answer onto the shared SERP shape. */
export function mapJsonseoAnswer(
  engine: SerpEngine, keyword: string, data: JsonseoAnswer, want: number, requestedPages: number,
): SerpResponse {
  const results: SerpResultItem[] = [];
  for (const r of data.results ?? []) {
    if (!r?.url) continue;
    const url = cleanSerpUrl(r.url);
    let domain = "";
    try { domain = new URL(url).hostname.replace(/^www\./, ""); } catch { /* keep "" */ }
    results.push({ position: results.length + 1, url, title: r.title ?? "", snippet: r.passage ?? "", domain });
  }
  // A miss in a short answer is not proof of absence (see `incomplete` on SerpResponse). Seen
  // live on the test key, both on queries that later returned in full:
  //   - Google answering 45 rows for a 100-deep request (the same request then returned 100);
  //     the docs name one such failure `next_unresolvable` — a next link that could not be
  //     followed, reported with exhausted: true;
  //   - Bing returning 2 rows on one page, not exhausted, that a minute later had 10.
  // So: an unexplained stop, a failed next page, or pages far thinner than a real SERP page.
  const gotPages = Math.max(1, Number(data.pages ?? 0));
  const short = results.length < want;
  const incomplete = short && (
    data.exhausted_reason === "next_unresolvable" ||
    (!data.exhausted && (gotPages < requestedPages || results.length < gotPages * HEALTHY_SERP_RESULTS))
  );
  const total = data.found_human || (typeof data.found === "number" ? String(data.found) : "");
  return {
    engine, provider: JSONSEO_PROVIDER_ID, keyword,
    results: results.slice(0, want),
    ...(total ? { totalCount: total } : {}),
    ...(incomplete ? { incomplete: true } : {}),
  };
}

/**
 * Error text for a non-200. 429/502/503 keep their number in the text so the rank tracker's
 * transient matcher retries them; 402/403/422 are configuration and must not be retried.
 */
export function jsonseoErrorText(status: number, body: string): string {
  let msg = body.replace(/\s+/g, " ").trim().slice(0, 200);
  try {
    const j = JSON.parse(body) as { message?: unknown };
    if (typeof j.message === "string") msg = j.message;
  } catch { /* non-JSON (502 can be HTML) */ }
  if (status === 402) return `jsonseo: insufficient balance — ${msg}`;
  if (status === 403) return `jsonseo: invalid API key — ${msg}`;
  return `jsonseo ${status}: ${msg}`;
}

export async function jsonseoSearch(apiKey: string, keyword: string, opts: SerpOptions): Promise<SerpResponse> {
  const engine: SerpEngine = opts.engine ?? "google";
  const params = jsonseoParams(engine, keyword, opts);
  if ("error" in params) return { engine, provider: JSONSEO_PROVIDER_ID, keyword, results: [], error: params.error };
  const want = Math.max(1, opts.num || 10);
  const requestedPages = Number(params.get("pages"));
  const url = `${BASE}/${engine}?${params.toString()}`;
  const startedAt = Date.now();
  try {
    const { res, call } = await loggedFetch(url, {
      method: "GET",
      headers: { Authorization: `Bearer ${apiKey.trim()}`, Accept: "application/json" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    }, { provider: JSONSEO_PROVIDER_ID });
    if (!res.ok) {
      const error = jsonseoErrorText(res.status, await res.text());
      call.finish({ error });
      return { engine, provider: JSONSEO_PROVIDER_ID, keyword, results: [], error };
    }
    const data = (await res.json()) as JsonseoAnswer;
    call.finish({ responseBody: data });
    return { ...mapJsonseoAnswer(engine, keyword, data, want, requestedPages), tookMs: Date.now() - startedAt };
  } catch (e) {
    const cause = (e as { cause?: { code?: string } })?.cause?.code;
    const name = (e as Error)?.name;
    const error = name === "TimeoutError" ? "jsonseo: timeout" : `сеть jsonseo: ${cause || (e as Error)?.message || "fetch failed"}`;
    return { engine, provider: JSONSEO_PROVIDER_ID, keyword, results: [], error };
  }
}
