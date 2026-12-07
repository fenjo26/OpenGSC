// Hourly switch detector. Pure: no Prisma, no network.
//
// A network that re-glues domains daily cannot be judged against "the same hour a week ago" — a
// domain that lives one day has no week. And it cannot be judged against its own last hours either:
// every site falls at night. So each host is judged by its SHARE of the whole portfolio's traffic:
// the night takes the same bite out of every host, a block takes it out of one.
//
//   share over the last k hours  vs  share over the `prevHours` hours before them
//
//   dropped(X, h)  ⇔ X averaged ≥ minBaseline users/hour before, held ≥ minShare of the traffic,
//                    and over the last k hours holds ≤ dropRatio of its previous share
//   rose(Y, h)     ⇔ Y averages ≥ minRise users/hour over the last k hours, holds ≥ minShare,
//                    and both its share and its users are ≥ riseRatio × what they were before
//
// An event is confirmed in the first hour its state holds (it did not hold the hour before). A
// drop paired with another host's rise (from `leadHours` before the loss began to a day after it,
// one rise per drop) is a switch; without one, a drop.
// Hours are integer UTC hour numbers (src/lib/rybbit/hours.ts).

export interface SwitchOptions {
  k: number;
  prevHours: number;
  minBaseline: number;
  minRise: number;
  minShare: number;
  dropRatio: number;
  riseRatio: number;
  pairWindowHours: number;
  /** How many hours before the loss began a rise may start and still count as the pickup. */
  leadHours: number;
}

export const DEFAULT_SWITCH_OPTIONS: SwitchOptions = {
  k: 3,
  prevHours: 12,
  minBaseline: 5,
  minRise: 5,
  minShare: 0.03,
  dropRatio: 0.25,
  riseRatio: 3,
  pairWindowHours: 24,
  leadHours: 6,
};

export interface DetectedEvent {
  kind: "switch" | "drop";
  fromHost: string;
  toHost: string | null;
  /** Hour the drop was confirmed. */
  hour: number;
  /** Hour the new host's rise was confirmed (switch only). */
  riseHour: number | null;
  /** Chain of the event: the dropped host's, else the new host's. */
  groupId: string | null;
  fromBaseline: number;
  fromLast: number;
  toLast: number | null;
  /** The new host has no chain and the dropped one has: the caller may add it to that chain. */
  joinsGroup: string | null;
}

type Series = Map<string, Map<number, number>>;

/**
 * @param series   host → (hour → users)
 * @param h0       the last finished hour
 * @param fromHour earliest confirmation hour to report (older ones were reported by earlier runs)
 * @param groupOf  host → chain id, for hosts in a chain
 */
export function detectSwitches(series: Series, h0: number, fromHour: number, groupOf: Map<string, string>, opts: Partial<SwitchOptions> = {}): DetectedEvent[] {
  const o = { ...DEFAULT_SWITCH_OPTIONS, ...opts };
  const hosts = [...series.keys()].sort();
  const v = (host: string, h: number) => series.get(host)?.get(h) ?? 0;

  const totals = new Map<number, number>();
  const total = (h: number) => {
    let t = totals.get(h);
    if (t === undefined) { t = 0; for (const x of hosts) t += v(x, h); totals.set(h, t); }
    return t;
  };
  const sums = (host: string, h: number) => {
    let win = 0, winTot = 0, prev = 0, prevTot = 0;
    for (let i = 0; i < o.k; i++) { win += v(host, h - i); winTot += total(h - i); }
    for (let j = o.k; j < o.k + o.prevHours; j++) { prev += v(host, h - j); prevTot += total(h - j); }
    return {
      avgWin: win / o.k, avgPrev: prev / o.prevHours,
      shareWin: winTot ? win / winTot : 0, sharePrev: prevTot ? prev / prevTot : 0,
      winTot,
    };
  };
  const dropState = (host: string, h: number) => {
    const s = sums(host, h);
    // (Almost) nothing came in across the whole portfolio for k hours: that is the tracker or a
    // dead night of a tiny network, and shares of nothing say nothing.
    if (s.winTot < o.k * o.minBaseline) return false;
    return s.avgPrev >= o.minBaseline && s.sharePrev >= o.minShare && s.shareWin <= o.dropRatio * s.sharePrev;
  };
  const riseState = (host: string, h: number) => {
    const s = sums(host, h);
    // Both the share AND the users themselves must grow: a morning grows users but not shares, and
    // a big neighbour dying grows everyone's share but not their users. Only a real pickup does both.
    return s.avgWin >= o.minRise && s.shareWin >= o.minShare && s.shareWin >= o.riseRatio * s.sharePrev && s.avgWin >= o.riseRatio * s.avgPrev;
  };

  const scanFrom = fromHour - o.pairWindowHours;
  const drops: { host: string; h: number }[] = [];
  const rises: { host: string; h: number }[] = [];
  for (const host of hosts) {
    let prevDrop = dropState(host, scanFrom - 1);
    let prevRise = riseState(host, scanFrom - 1);
    for (let h = scanFrom; h <= h0; h++) {
      const d = dropState(host, h);
      const r = riseState(host, h);
      if (d && !prevDrop && h >= fromHour) drops.push({ host, h });
      if (r && !prevRise) rises.push({ host, h });
      prevDrop = d; prevRise = r;
    }
  }

  // Pairing. A rise can explain a drop when it starts no earlier than `leadHours` before the traffic
  // began to go (the new domain is often switched on a little before the old one is dropped) and
  // within a day after. Same chain beats a host with no chain beats anything else; a host of
  // ANOTHER chain is somebody else's slot. Each rise explains one drop — the one closest in time —
  // so a new launch cannot turn every unrelated drop of the day into a "switch".
  const lossStart = (d: { h: number }) => d.h - (o.k - 1);
  const candidates: { di: number; ri: number; rank: number; gap: number }[] = [];
  drops.forEach((d, di) => {
    const g = groupOf.get(d.host) ?? null;
    rises.forEach((r, ri) => {
      if (r.host === d.host) return;
      if (r.h < lossStart(d) - o.leadHours || r.h > d.h + o.pairWindowHours) return;
      const hg = groupOf.get(r.host) ?? null;
      const rank = g && hg === g ? 3 : !hg ? 2 : !g ? 1 : 0;
      if (rank) candidates.push({ di, ri, rank, gap: Math.abs(r.h - lossStart(d)) });
    });
  });
  candidates.sort((a, b) => b.rank - a.rank || a.gap - b.gap || drops[a.di].host.localeCompare(drops[b.di].host) || rises[a.ri].host.localeCompare(rises[b.ri].host));
  const pairOf = new Map<number, number>();
  const usedRise = new Set<number>();
  for (const c of candidates) {
    if (pairOf.has(c.di) || usedRise.has(c.ri)) continue;
    pairOf.set(c.di, c.ri);
    usedRise.add(c.ri);
  }
  // The new host's level: its average over the hours it has been up, at most k after the rise.
  const levelAfter = (host: string, h: number) => {
    const xs: number[] = [];
    for (let x = h - (o.k - 1); x <= Math.min(h0, h + o.k - 1); x++) { const y = v(host, x); if (y > 0) xs.push(y); }
    return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;
  };

  const out: DetectedEvent[] = [];
  drops.forEach((d, di) => {
    const g = groupOf.get(d.host) ?? null;
    const r = pairOf.has(di) ? rises[pairOf.get(di)!] : null;
    const s = sums(d.host, d.h);
    const toGroup = r ? groupOf.get(r.host) ?? null : null;
    out.push({
      kind: r ? "switch" : "drop",
      fromHost: d.host,
      toHost: r?.host ?? null,
      hour: d.h,
      riseHour: r?.h ?? null,
      groupId: g ?? toGroup,
      fromBaseline: Math.round(s.avgPrev),
      fromLast: Math.round(s.avgWin),
      toLast: r ? Math.round(levelAfter(r.host, r.h)) : null,
      joinsGroup: r && g && !toGroup ? g : null,
    });
  });
  return out.sort((a, b) => b.hour - a.hour || a.fromHost.localeCompare(b.fromHost));
}
