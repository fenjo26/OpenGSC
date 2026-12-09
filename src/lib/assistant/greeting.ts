import "server-only";
// The chat's opening card, built from the instance's own numbers — no model call, no tokens.
//
// It answers the question a person opens the assistant with on a Monday — "what happened?" —
// before they have typed anything, and it is what makes the assistant a quicker look than the
// digest for that one glance. The digest is not replaced: it arrives on a schedule to a channel
// the person is not sitting in front of; this answers the moment they look.
//
// Two rules from earlier bugs in this codebase are load-bearing here:
//
//   • only the date-only rollup rows count. DailyMetric keeps page and query rows too, and
//     summing those next to the rollup counts the same clicks twice;
//   • only `searchType = "web"`. The rollup is synced once per search type, so an unfiltered sum
//     counts the portfolio five times (the traffic-drop alert masked real drops this way).
import { prisma } from "@/lib/prisma";

/** Days in each of the two compared windows. */
/** A site as people say it: the domain, without the scheme, the trailing slash or a Search Console prefix. */
export const displayHost = (url: string): string =>
  url.replace(/^sc-domain:/, "").replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/+$/, "");

export const GREETING_DAYS = 28;
/** A site with fewer clicks than this in the earlier window is too small to call a drop. */
const DROP_FLOOR_CLICKS = 50;

export interface SiteMove {
  host: string;
  cur: number;
  prev: number;
  /** Percent change against the earlier window; null when there is nothing to compare to. */
  pct: number | null;
}

export interface Greeting {
  /** Sites on the dashboard — not hidden, not archived. */
  sites: number;
  /** Web-search clicks of the whole portfolio: the last 28 days against the 28 before. */
  clicks: { cur: number; prev: number; pct: number | null } | null;
  /** The site that lost the most clicks, when one did. */
  dropper: SiteMove | null;
  /** The site that gained the most clicks, when one did. */
  gainer: SiteMove | null;
  /** Alerts that fired in the last 7 days. */
  alerts7d: number;
}

const pct = (cur: number, prev: number): number | null => (prev > 0 ? Math.round(((cur - prev) / prev) * 1000) / 10 : null);

async function clicksBySite(userId: string, from: Date, to: Date): Promise<Map<string, number>> {
  try {
    const rows = await prisma.dailyMetric.groupBy({
      by: ["siteId"],
      where: {
        url: "", query: "", searchType: "web",
        date: { gte: from, lt: to },
        site: { userId, hidden: false, archivedAt: null },
      },
      _sum: { clicks: true },
    });
    return new Map(rows.map(r => [r.siteId, r._sum.clicks ?? 0]));
  } catch {
    return new Map();
  }
}

export async function buildGreeting(userId: string, now: Date = new Date()): Promise<Greeting> {
  const day = 86_400_000;
  // Whole days only: today is half-lived and would read as a drop.
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const mid = new Date(end.getTime() - GREETING_DAYS * day);
  const start = new Date(mid.getTime() - GREETING_DAYS * day);

  const [sites, cur, prev, alerts7d] = await Promise.all([
    prisma.site.count({ where: { userId, hidden: false, archivedAt: null } }).catch(() => 0),
    clicksBySite(userId, mid, end),
    clicksBySite(userId, start, mid),
    prisma.alertEvent.count({ where: { userId, createdAt: { gte: new Date(end.getTime() - 7 * day) } } }).catch(() => 0),
  ]);

  const hosts = cur.size || prev.size
    ? new Map((await prisma.site.findMany({ where: { userId }, select: { id: true, url: true } }).catch(() => [])).map(s => [s.id, s.url]))
    : new Map<string, string>();
  const move = (siteId: string): SiteMove | null => {
    const host = hosts.get(siteId);
    if (!host) return null;
    const c = cur.get(siteId) ?? 0;
    const p = prev.get(siteId) ?? 0;
    return { host: displayHost(host), cur: c, prev: p, pct: pct(c, p) };
  };
  let dropper: SiteMove | null = null;
  let gainer: SiteMove | null = null;
  for (const siteId of new Set([...cur.keys(), ...prev.keys()])) {
    const m = move(siteId);
    if (!m) continue;
    const delta = m.cur - m.prev;
    if (delta < 0 && m.prev >= DROP_FLOOR_CLICKS && (!dropper || delta < dropper.cur - dropper.prev)) dropper = m;
    if (delta > 0 && (!gainer || delta > gainer.cur - gainer.prev)) gainer = m;
  }
  const sum = (map: Map<string, number>) => [...map.values()].reduce((a, b) => a + b, 0);
  const c = sum(cur);
  const p = sum(prev);
  return {
    sites,
    clicks: c || p ? { cur: c, prev: p, pct: pct(c, p) } : null,
    dropper,
    gainer,
    alerts7d,
  };
}
