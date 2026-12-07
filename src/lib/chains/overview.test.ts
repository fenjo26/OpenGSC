// Portfolio chain grouping, deltas and the capped move suggestions (src/lib/chains/overview.ts).

import { test } from "node:test";
import assert from "node:assert/strict";
import { groupChains, deltaPct, switchSuggestions } from "./overview";
import type { DayClicks, SiteMoveRow } from "../siteMoves/chain";
import { shiftYmd } from "../periodWindow";

const mv = (id: string, from: string, to: string, date: string): SiteMoveRow =>
  ({ id, fromSiteId: from, toSiteId: to, date, reason: "other", redirect301: false, note: null });

test("groupChains: one group per chain, newest last move first, sites without moves left out", () => {
  // a1 → a2 → a3 (last move 2026-10-01), b1 → b2 → b3 (last move 2026-11-15); s1..s4 have no moves.
  const moves = [mv("m1", "a1", "a2", "2026-09-01"), mv("m2", "a2", "a3", "2026-10-01"), mv("m3", "b1", "b2", "2026-11-01"), mv("m4", "b2", "b3", "2026-11-15")];
  const groups = groupChains(moves);
  assert.equal(groups.length, 2);
  assert.deepEqual(groups.map(g => g.id), ["b1", "a1"]);
  assert.deepEqual(groups[1].siteIds, ["a1", "a2", "a3"]);
  assert.deepEqual(groups[1].moves.map(m => m.id), ["m1", "m2"]);
  assert.ok(!groups.some(g => g.siteIds.includes("s1")));
});

test("groupChains: the chain through a middle site is the same group as through its head", () => {
  const moves = [mv("m2", "a2", "a3", "2026-10-01"), mv("m1", "a1", "a2", "2026-09-01")];
  const groups = groupChains(moves);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].id, "a1");
  assert.deepEqual(groups[0].siteIds, ["a1", "a2", "a3"]);
});

test("deltaPct: a previous zero is no answer, not 0 % and not infinity", () => {
  assert.equal(deltaPct(120, 100), 20);
  assert.equal(deltaPct(5, 0), null);
  assert.equal(deltaPct(0, 10), -100);
});

// A loses everything on 2026-11-01; B, C, D, E all start that day with 50, 40, 30, 20 clicks a day.
const TODAY = "2026-12-01";
function series(): Map<string, DayClicks[]> {
  const range = (from: string, to: string, clicks: number) => {
    const out: DayClicks[] = [];
    for (let d = from; d <= to; d = shiftYmd(d, 1)) out.push({ day: d, clicks });
    return out;
  };
  return new Map([
    ["A", [...range("2026-07-01", "2026-10-31", 100), ...range("2026-11-01", TODAY, 0)]],
    ["B", range("2026-11-01", TODAY, 50)],
    ["C", range("2026-11-01", TODAY, 40)],
    ["D", range("2026-11-01", TODAY, 30)],
    ["E", range("2026-11-01", TODAY, 20)],
  ]);
}

test("switchSuggestions keeps at most three targets per drop, the ones that picked up the most", () => {
  const out = switchSuggestions(series(), [], TODAY);
  assert.equal(out.length, 3);
  assert.deepEqual(out.map(s => s.toSiteId).sort(), ["B", "C", "D"]);
  assert.ok(out.every(s => s.fromSiteId === "A"));
});

test("switchSuggestions drops pairs that cannot be linked", () => {
  // B already has a move in, so A → B would conflict; E steps up into the three.
  const out = switchSuggestions(series(), [mv("m1", "X", "B", "2026-11-01")], TODAY);
  assert.deepEqual(out.map(s => s.toSiteId).sort(), ["C", "D", "E"]);
  // A already moved somewhere: nothing from A can be linked any more.
  assert.deepEqual(switchSuggestions(series(), [mv("m2", "A", "Z", "2026-11-01")], TODAY), []);
});
