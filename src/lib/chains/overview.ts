// Portfolio view of domain chains. Pure: no Prisma, no network — the chain rules themselves live in
// src/lib/siteMoves/chain.ts and are only read here.

import { buildChain, detectTrafficMoves, moveConflict, type DayClicks, type SiteMoveRow } from "@/lib/siteMoves/chain";
import { shiftYmd } from "@/lib/periodWindow";

export interface ChainGroup {
  /** id of the chain's head site. Stable until the chain gets an earlier site. */
  id: string;
  /** Every site of the chain in move order: from the head to the last. */
  siteIds: string[];
  /** moves[i] links siteIds[i] → siteIds[i+1]. */
  moves: SiteMoveRow[];
}

/** The user's chains: groups of sites linked by moves. A site with no moves is not in here. */
export function groupChains(moves: SiteMoveRow[]): ChainGroup[] {
  const ids = new Set<string>();
  for (const m of moves) { ids.add(m.fromSiteId); ids.add(m.toSiteId); }
  const byHead = new Map<string, ChainGroup>();
  for (const id of ids) {
    const c = buildChain(moves, id);
    const head = c.sites[0];
    if (!byHead.has(head)) byHead.set(head, { id: head, siteIds: c.sites, moves: c.moves });
  }
  const last = (g: ChainGroup) => (g.moves.length ? g.moves[g.moves.length - 1].date : "");
  return [...byHead.values()].sort((a, b) => {
    const d = last(b).localeCompare(last(a));
    return d !== 0 ? d : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}

/** Percentage change. null when the previous value was 0: that is neither 0 % nor infinity. */
export function deltaPct(curr: number, prev: number): number | null {
  if (!prev) return null;
  return Math.round(((curr - prev) / prev) * 100);
}

export interface SwitchSuggestion { fromSiteId: string; toSiteId: string; date: string }

/** Moves recognised from the traffic but not linked yet. */
export function switchSuggestions(daily: Map<string, DayClicks[]>, moves: SiteMoveRow[], today: string, perDrop = 3): SwitchSuggestion[] {
  const found = detectTrafficMoves(daily, today).filter(c => moveConflict(moves, c.fromSiteId, c.toSiteId) === null);
  // A new site in the same fortnight fits every drop; without a cap the list becomes a grid of
  // everyone against everyone. Keep the candidates that actually picked up the most traffic.
  const sum14 = (id: string, from: string) => {
    const to = shiftYmd(from, 13);
    let s = 0;
    for (const r of daily.get(id) ?? []) if (r.day >= from && r.day <= to) s += r.clicks;
    return s;
  };
  const byFrom = new Map<string, { s: SwitchSuggestion; score: number }[]>();
  for (const c of found) {
    const list = byFrom.get(c.fromSiteId) ?? [];
    list.push({ s: { fromSiteId: c.fromSiteId, toSiteId: c.toSiteId, date: c.date }, score: sum14(c.toSiteId, c.date) });
    byFrom.set(c.fromSiteId, list);
  }
  const out: SwitchSuggestion[] = [];
  for (const list of byFrom.values()) {
    list.sort((a, b) => b.score - a.score || a.s.toSiteId.localeCompare(b.s.toSiteId));
    for (const x of list.slice(0, Math.max(0, perDrop))) out.push(x.s);
  }
  return out.sort((a, b) => b.date.localeCompare(a.date) || a.fromSiteId.localeCompare(b.fromSiteId) || a.toSiteId.localeCompare(b.toSiteId));
}
