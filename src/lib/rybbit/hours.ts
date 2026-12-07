// Hour arithmetic for Rybbit series. Every query to Rybbit runs in UTC, so a bucket label
// "YYYY-MM-DD HH:MM:SS" is a UTC wall clock; it is turned into an integer hour number and all maths
// is on those integers — no server time zone, no DST.

export const HOUR_MS = 3_600_000;

/** Integer hour number of an instant (hours since the epoch, UTC). */
export const hourOf = (d: Date | number) => Math.floor((typeof d === "number" ? d : d.getTime()) / HOUR_MS);

/** Hour number of a Rybbit bucket label; null when it does not parse. */
export function parseBucket(time: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2})/.exec(String(time || ""));
  if (!m) return null;
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4]) / HOUR_MS;
}

/** "YYYY-MM-DD HH:00:00" (UTC) of an hour number — the format Rybbit takes and returns. */
export function hourLabel(h: number): string {
  return new Date(h * HOUR_MS).toISOString().slice(0, 13).replace("T", " ") + ":00:00";
}

/** The last finished hour at `now`. The running hour is never counted: it is half empty. */
export const lastFullHour = (now: Date) => hourOf(now) - 1;
