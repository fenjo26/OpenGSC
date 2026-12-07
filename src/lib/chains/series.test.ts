// Stacked chart series for the chain views (src/lib/chains/series.ts).

import { test } from "node:test";
import assert from "node:assert/strict";
import { buildStackedSeries } from "./series";

const DAYS = ["2026-11-01", "2026-11-02"];
const per = new Map([
  ["a", new Map([["2026-11-01", 5], ["2026-11-02", 6]])],
  ["b", new Map([["2026-11-02", 3]])],
  ["c", new Map([["2026-11-01", 1], ["2026-11-02", 2]])],
]);

test("a day without a value is 0", () => {
  const { series } = buildStackedSeries(DAYS, per, ["a", "b", "c"], "all");
  assert.equal(series[0].b, 0);
  assert.equal(series[1].b, 3);
});

test("limit 2 of 3 sites: two columns and __rest equal to the third", () => {
  const r = buildStackedSeries(DAYS, per, ["a", "b", "c"], 2);
  assert.deepEqual(r.shown, ["a", "b"]);
  assert.equal(r.restCount, 1);
  assert.deepEqual(r.series[0], { date: "2026-11-01", a: 5, b: 0, __rest: 1 });
  assert.deepEqual(r.series[1], { date: "2026-11-02", a: 6, b: 3, __rest: 2 });
});

test("limit all: every site has a column and there is no __rest", () => {
  const r = buildStackedSeries(DAYS, per, ["a", "b", "c"], "all");
  assert.equal(r.restCount, 0);
  assert.ok(r.series.every(row => !("__rest" in row) && "a" in row && "b" in row && "c" in row));
});

test("restCount 0 means no __rest column in any row", () => {
  const r = buildStackedSeries(DAYS, per, ["a", "b", "c"], 3);
  assert.equal(r.restCount, 0);
  assert.ok(r.series.every(row => !("__rest" in row)));
});
