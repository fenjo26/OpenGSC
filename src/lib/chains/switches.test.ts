// Hourly switch detector (src/lib/chains/switches.ts).

import { test } from "node:test";
import assert from "node:assert/strict";
import { detectSwitches } from "./switches";

// A day/night rhythm: 100 users at noon, 10 at 3 AM — every host breathes the same way.
const rhythm = (h: number) => 10 + 90 * Math.max(0, Math.sin(((h % 24) - 6) / 24 * 2 * Math.PI) ** 2);
const H0 = 1000 * 24 + 23; // the last finished hour of some day
function build(fill: Record<string, (h: number) => number>, from = H0 - 72) {
  const m = new Map<string, Map<number, number>>();
  for (const [host, f] of Object.entries(fill)) {
    const s = new Map<number, number>();
    for (let h = from; h <= H0; h++) { const x = Math.round(f(h)); if (x) s.set(h, x); }
    m.set(host, s);
  }
  return m;
}

test("night is not a drop: every host falls together", () => {
  const s = build({ a: h => 3 * rhythm(h), b: h => 2 * rhythm(h), c: h => rhythm(h) });
  assert.deepEqual(detectSwitches(s, H0, H0 - 48, new Map()), []);
});

test("a host blocked at hour T and a new one picking it up is one switch inside the chain", () => {
  const T = H0 - 10;
  const s = build({
    old: h => (h < T ? 3 * rhythm(h) : 0),
    fresh: h => (h >= T + 1 ? 3 * rhythm(h) : 0),
    other: h => rhythm(h),
    stranger: h => (h >= T ? 2 * rhythm(h) : 0), // a launch of another chain in the same hours
  });
  const groups = new Map([["old", "g1"], ["fresh", "g1"], ["stranger", "g2"]]);
  const ev = detectSwitches(s, H0, H0 - 30, groups);
  const sw = ev.filter(e => e.fromHost === "old");
  assert.equal(sw.length, 1);
  assert.equal(sw[0].kind, "switch");
  assert.equal(sw[0].toHost, "fresh");
  assert.equal(sw[0].groupId, "g1");
  assert.equal(sw[0].hour, T + 2, "confirmed on the third hour in a row");
  assert.equal(sw[0].joinsGroup, null, "already in the chain");
  assert.ok(sw[0].fromBaseline > 0 && sw[0].fromLast === 0);
});

test("the new host has no chain yet: the switch says which chain it joins", () => {
  const T = H0 - 10;
  const s = build({ old: h => (h < T ? 3 * rhythm(h) : 0), fresh: h => (h >= T ? 3 * rhythm(h) : 0), other: h => rhythm(h) });
  const ev = detectSwitches(s, H0, H0 - 30, new Map([["old", "g1"]]));
  assert.equal(ev.length, 1);
  assert.equal(ev[0].toHost, "fresh");
  assert.equal(ev[0].joinsGroup, "g1");
});

test("nobody picks it up: a drop", () => {
  const T = H0 - 10;
  const s = build({ old: h => (h < T ? 3 * rhythm(h) : 0), other: h => rhythm(h), third: h => rhythm(h) });
  const ev = detectSwitches(s, H0, H0 - 30, new Map());
  assert.equal(ev.length, 1);
  assert.equal(ev[0].kind, "drop");
  assert.equal(ev[0].toHost, null);
});

test("events confirmed before fromHour are not reported again", () => {
  const T = H0 - 40;
  const s = build({ old: h => (h < T ? 3 * rhythm(h) : 0), fresh: h => (h >= T ? 3 * rhythm(h) : 0), other: h => rhythm(h) }, H0 - 120);
  assert.equal(detectSwitches(s, H0, H0 - 30, new Map()).length, 0);
  assert.equal(detectSwitches(s, H0, H0 - 60, new Map()).length, 1);
});

test("a whole portfolio going silent (tracker down) is not a drop of every host", () => {
  const T = H0 - 10;
  const s = build({ a: h => (h < T ? 3 * rhythm(h) : 0), b: h => (h < T ? 2 * rhythm(h) : 0) });
  assert.deepEqual(detectSwitches(s, H0, H0 - 30, new Map()), []);
});

test("a small host below minBaseline is never reported", () => {
  const T = H0 - 10;
  const s = build({ tiny: h => (h < T ? 2 : 0), big: h => 5 * rhythm(h) });
  assert.deepEqual(detectSwitches(s, H0, H0 - 30, new Map()), []);
});

test("a giant dying lifts everyone's share, but nobody 'picked it up': a drop, not a switch", () => {
  const T = H0 - 10;
  const s = build({ giant: h => (h < T ? 30 * rhythm(h) : 0), small1: h => rhythm(h), small2: h => rhythm(h) });
  const ev = detectSwitches(s, H0, H0 - 30, new Map());
  assert.equal(ev.length, 1);
  assert.equal(ev[0].kind, "drop");
});

test("a rise long before the loss is not its pickup, and one rise explains one drop — the closest", () => {
  const T = H0 - 10;
  const s = build({
    early: h => (h >= T - 14 ? 3 * rhythm(h) : 0),      // launched 14 h before anything dropped
    lost: h => (h < T ? 2 * rhythm(h) : 0),             // loses its traffic at T
    lost2: h => (h < T - 4 ? 2 * rhythm(h) : 0),        // loses its traffic at T−4
    fresh: h => (h >= T ? 2 * rhythm(h) : 0),           // picks up at T
    other: h => 4 * rhythm(h),
  });
  const ev = detectSwitches(s, H0, H0 - 30, new Map());
  const by = new Map(ev.map(e => [e.fromHost, e]));
  assert.equal(by.get("lost")?.toHost, "fresh");
  assert.equal(by.get("lost2")?.kind, "drop", "fresh is taken by the closer drop; early is too early");
});
