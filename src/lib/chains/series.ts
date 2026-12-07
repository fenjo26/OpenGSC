// Stacked per-day series for the chain charts. Pure: no Prisma, no network.

export const REST_KEY = "__rest";

/**
 * Stacked series for a chart: one row per day, one column per site.
 * @param days        "YYYY-MM-DD" ascending, every day of the window
 * @param perSite     site id → (day → value). A missing day is 0
 * @param order       site ids by significance (usually by the period sum, descending)
 * @param limit       how many sites from the start of `order` get their own column; the rest are
 *                    summed into "__rest". "all" — every site gets its own column
 */
export function buildStackedSeries(
  days: string[],
  perSite: Map<string, Map<string, number>>,
  order: string[],
  limit: number | "all",
): { series: Array<Record<string, number | string>>; shown: string[]; restCount: number } {
  const n = limit === "all" ? order.length : Math.max(0, Math.floor(limit));
  const shown = order.slice(0, n);
  const rest = order.slice(n);
  const series = days.map(day => {
    const row: Record<string, number | string> = { date: day };
    for (const id of shown) row[id] = perSite.get(id)?.get(day) ?? 0;
    if (rest.length) {
      let s = 0;
      for (const id of rest) s += perSite.get(id)?.get(day) ?? 0;
      row[REST_KEY] = s;
    }
    return row;
  });
  return { series, shown, restCount: rest.length };
}
