// Automatic GSC sync — the settings half. The scheduler itself is in syncScheduler.ts.
//
// Stored as JSON in User.syncSettings and read with raw SQL, the same convention as
// digestSettings and alertSettings: an instance that hasn't run `prisma db push` yet gets the
// defaults instead of an exception, so a missing column degrades into "the feature is off".
//
// The hour is kept in the user's own time zone rather than in UTC, unlike the digest. The reason
// is that this setting is chosen against a working day — "have the data ready before I sit down
// at ten" — and a UTC hour silently drifts an hour away from that twice a year, at exactly the
// moment nobody is looking at it.

import { rawQuery, rawExec } from "@/lib/db/raw";
import type { SyncFailureKind, SyncHealthState } from "@/lib/gscSyncHealth";

export type { SyncFailureKind, SyncHealthState };

/**
 * The last run the dashboard should describe. Written on every finished sync, success
 * or not. `failureKind` is null when the run had nothing to warn about.
 */
export type SyncOutcome = {
  at: string;
  sitesSynced: number;
  accountErrors: number;
  siteErrors: number;
  needsReauth: boolean;
  failureKind: SyncFailureKind | null;
  /**
   * Hostnames of the properties that errored in this run, so "N sites didn't update" can be
   * turned into a filter that names them. Capped — a runaway run that fails every property
   * must not bloat User.syncSettings with hundreds of entries.
   */
  failedSites?: string[];
};

export type SyncSchedule = {
  enabled: boolean;
  /** 0–23, in `timeZone`. */
  hour: number;
  /** IANA name, e.g. "Europe/Athens". Filled in by the browser when the user saves. */
  timeZone: string;
  /** ISO timestamp of the last run this schedule triggered, or null. */
  lastRunAt: string | null;
  /**
   * ISO timestamp of the last completed sync of any kind, scheduled or pressed by hand.
   *
   * Kept here rather than only in the scheduler's own `lastRunAt` because it answers a different
   * question: not "has today's schedule fired" but "how old is the data on screen". The server
   * used to answer that from a module-level variable, which every restart wiped — leaving the
   * dashboard showing a sync from days ago while the settings page, reading this row, showed one
   * from this morning. Two screens disagreeing about the same event.
   */
  lastCompletedAt?: string | null;
  /**
   * What the last finished sync actually did. Survives a restart, unlike the in-memory
   * `lastSyncResult`, so a revoked token is still on screen the next morning.
   */
  lastOutcome?: SyncOutcome | null;
  /**
   * Consecutive scheduled-sync failures. Manual syncs do not touch it. `alerted` is set
   * only after Telegram accepted the one message for this streak.
   */
  syncHealth?: SyncHealthState | null;
  /**
   * ISO timestamp of the last daily Bing/Yandex refresh this schedule triggered, or null.
   *
   * A stamp of its own rather than `lastRunAt`, so neither run drags the other along: a Google run
   * that crashed is retried on the next tick, and that retry must not pull Bing a second time.
   */
  enginesRunAt?: string | null;
};

export const DEFAULT_SYNC_SCHEDULE: SyncSchedule = {
  enabled: false,
  hour: 9,
  timeZone: "UTC",
  lastRunAt: null,
  lastCompletedAt: null,
  lastOutcome: null,
  syncHealth: null,
  enginesRunAt: null,
};

/** How many failed-site hostnames survive into the persisted outcome. */
const MAX_FAILED_SITES = 100;

export async function getSyncSchedule(userId: string): Promise<SyncSchedule> {
  try {
    const rows: { syncSettings: string | null }[] =
      await rawQuery(`SELECT syncSettings FROM "User" WHERE id = ?`, userId);
    const raw = rows?.[0]?.syncSettings;
    return raw ? { ...DEFAULT_SYNC_SCHEDULE, ...JSON.parse(raw) } : DEFAULT_SYNC_SCHEDULE;
  } catch {
    return DEFAULT_SYNC_SCHEDULE; // column not there yet, or unparseable JSON
  }
}

export async function saveSyncSchedule(userId: string, s: SyncSchedule): Promise<void> {
  await rawExec(`UPDATE "User" SET syncSettings = ? WHERE id = ?`, JSON.stringify(s), userId);
}

/** Sanitise whatever the client sent. An invalid zone would otherwise disable the schedule silently. */
export function normalise(input: Partial<SyncSchedule>, current: SyncSchedule): SyncSchedule {
  const hour = Number(input.hour);
  return {
    enabled: input.enabled ?? current.enabled,
    hour: Number.isInteger(hour) && hour >= 0 && hour <= 23 ? hour : current.hour,
    timeZone: isValidZone(input.timeZone) ? input.timeZone! : current.timeZone,
    // The timestamps are the server's to write. Carried over explicitly rather than spread from
    // `current`, so that saving the form cannot erase them by omission.
    lastRunAt: current.lastRunAt,
    lastCompletedAt: current.lastCompletedAt ?? null,
    lastOutcome: current.lastOutcome ?? null,
    syncHealth: current.syncHealth ?? null,
    enginesRunAt: current.enginesRunAt ?? null,
  };
}

/**
 * Remember how a sync ended, for every user whose account it covered.
 *
 * A run is instance-wide, so there is no single owner to attribute it to; writing it to each
 * synced user's row keeps the answer available to whoever asks. A timestamp that did not save
 * is not a reason to treat the run as failed — the catch below ignores that.
 *
 * `lastCompletedAt` moves only when the run had no account or site errors. A revoked
 * token used to stamp "completed just now", and the button then showed that time as if
 * the data were fresh. The outcome itself is always stored, so the warning survives
 * the process restart that wipes the in-memory result.
 */
export async function recordSyncFinished(
  userIds: string[],
  outcome: {
    when: Date;
    sitesSynced: number;
    accountErrors: number;
    siteErrors: number;
    needsReauth: boolean;
    failureKind: SyncFailureKind | null;
    failedSites?: string[];
  },
): Promise<void> {
  const failed = outcome.accountErrors > 0 || outcome.siteErrors > 0 || outcome.needsReauth;
  const stamp = outcome.when.toISOString();
  const lastOutcome: SyncOutcome = {
    at: stamp,
    sitesSynced: outcome.sitesSynced,
    accountErrors: outcome.accountErrors,
    siteErrors: outcome.siteErrors,
    needsReauth: outcome.needsReauth || outcome.failureKind === "reauth",
    failureKind: failed ? (outcome.failureKind ?? "other") : null,
    failedSites: (outcome.failedSites ?? []).slice(0, MAX_FAILED_SITES),
  };
  for (const userId of new Set(userIds)) {
    try {
      const current = await getSyncSchedule(userId);
      await saveSyncSchedule(userId, {
        ...current,
        lastCompletedAt: failed ? (current.lastCompletedAt ?? null) : stamp,
        lastOutcome,
      });
    } catch { /* column missing, or the row went away mid-run */ }
  }
}

export function isValidZone(tz?: string | null): boolean {
  if (!tz) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** Local wall-clock hour in `tz`, or null if the zone is unusable. */
export function hourIn(tz: string, at: Date): number | null {
  try {
    // hour12:false reports midnight as "24" in some ICU builds — hence the modulo.
    const h = Number(new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "2-digit", hour12: false }).format(at));
    return Number.isFinite(h) ? h % 24 : null;
  } catch {
    return null;
  }
}

/** Local calendar day in `tz` as YYYY-MM-DD — the unit "once a day" is counted in. */
export function dayIn(tz: string, at: Date): string | null {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
  } catch {
    return null;
  }
}

/**
 * Is this schedule due right now?
 *
 * Due once per local day, from the configured hour onwards — not only exactly at it. The tick
 * runs every fifteen minutes, but a server that was asleep, restarting or mid-deploy at nine
 * o'clock would otherwise skip the day entirely and the dashboard would be a day stale with no
 * indication why. Catching up late is the lesser of the two surprises.
 */
export function isDue(s: SyncSchedule, now: Date): boolean {
  if (!s.enabled) return false;

  const today = dayIn(s.timeZone, now);
  const hour = hourIn(s.timeZone, now);
  if (today === null || hour === null) return false; // unusable zone: stay off rather than guess
  if (hour < s.hour) return false;

  if (!s.lastRunAt) return true;
  const last = new Date(s.lastRunAt);
  if (isNaN(last.getTime())) return true;
  return dayIn(s.timeZone, last) !== today;
}
