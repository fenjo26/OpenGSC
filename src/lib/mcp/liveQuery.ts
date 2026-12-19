// query_gsc_live arguments, kept pure so they can be tested without Google or a database.
//
// Two things the tool did not do:
//   • explicit dates — it knew only `days`, so a caller asking for 2026-11-01 → 2026-12-08
//     silently got the last 28 days instead;
//   • the generative AI scope — since December 2026 the Search Analytics API takes
//     `scope: "generativeAi"` and then returns clicks, impressions and CTR from generative AI
//     features only (AI Overviews and AI Mode in Search, Discover's AI features), from
//     2026-05-18 on. Google publishes no query breakdown and no position for it.
//     https://developers.google.com/search/blog/2026/12/search-console-api-ai-platforms

/** The one scope value this tool sends, written as Google's announcement writes it. */
export const GENERATIVE_AI_SCOPE = "generativeAi";

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;

function isRealDay(s: string): boolean {
  if (!ISO_DAY.test(s)) return false;
  const t = Date.parse(`${s}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === s;
}

const given = (v: unknown): string | null => (v == null || String(v).trim() === "" ? null : String(v).trim());

/**
 * The range a caller asked for, or null when it asked for none (the `days` lookback applies).
 * Both ends are included, as in Search Console. A half range is refused rather than completed:
 * guessing the missing end is how the tool came to answer a different window than the one asked.
 */
export function explicitRange(startDate: unknown, endDate: unknown): { startDate: string; endDate: string; days: number } | null {
  const start = given(startDate), end = given(endDate);
  if (!start && !end) return null;
  if (!start || !end) throw new Error("Pass both startDate and endDate (YYYY-MM-DD), or neither and use days.");
  if (!isRealDay(start) || !isRealDay(end)) {
    throw new Error(`startDate and endDate must be real days written YYYY-MM-DD (got "${start}" and "${end}").`);
  }
  if (start > end) throw new Error(`startDate ${start} is after endDate ${end}.`);
  const days = Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / DAY_MS) + 1;
  return { startDate: start, endDate: end, days };
}

/**
 * The scope to send to Google, or undefined for overall performance (Google's default).
 * Passed through as written; anything else is refused rather than translated.
 */
export function liveScope(scope: unknown, dimensions: string[]): typeof GENERATIVE_AI_SCOPE | undefined {
  const value = given(scope);
  if (!value) return undefined;
  if (value !== GENERATIVE_AI_SCOPE) {
    throw new Error(`Unknown scope "${value}". The only scope is "${GENERATIVE_AI_SCOPE}"; omit it for overall Search performance.`);
  }
  if (dimensions.includes("query")) {
    throw new Error(
      `scope "${GENERATIVE_AI_SCOPE}" cannot be grouped by query: Google publishes no query (and no position) for generative AI features. ` +
      "Use page, country, device or date.",
    );
  }
  return GENERATIVE_AI_SCOPE;
}
