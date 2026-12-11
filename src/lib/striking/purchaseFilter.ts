// Striking distance: filter rows by when their query + URL pair was last bought (MagicLinks).
// Pure — the component passes in the purchase ledger it already loads for the ✦ badges.

export type PurchaseFilter = "any" | "bought7" | "bought30" | "notSince" | "never";
export const PURCHASE_FILTERS: readonly PurchaseFilter[] = ["any", "bought7", "bought30", "notSince", "never"];
export const isPurchaseFilter = (v: unknown): v is PurchaseFilter =>
  typeof v === "string" && (PURCHASE_FILTERS as readonly string[]).includes(v);

const DAY = 86_400_000;

/**
 * Does a row whose pair was last bought at `lastAt` (ISO; undefined = never) pass the filter?
 *   bought7 / bought30 — bought within the last 7 / 30 days
 *   notSince           — bought before, but nothing on or after `sinceDay` (YYYY-MM-DD)
 *   never              — no purchase at all
 * `notSince` without a valid date passes every bought row (the filter is not set up yet).
 */
export function passesPurchaseFilter(lastAt: string | undefined, filter: PurchaseFilter, sinceDay: string, now = Date.now()): boolean {
  if (filter === "any") return true;
  if (filter === "never") return !lastAt;
  if (!lastAt) return false;
  const at = Date.parse(lastAt);
  if (Number.isNaN(at)) return false;
  if (filter === "bought7") return now - at <= 7 * DAY;
  if (filter === "bought30") return now - at <= 30 * DAY;
  // notSince: the last purchase is strictly before the chosen day.
  if (!/^\d{4}-\d{2}-\d{2}$/.test(sinceDay)) return true;
  return lastAt.slice(0, 10) < sinceDay;
}
