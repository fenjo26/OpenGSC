import { test } from "node:test";
import assert from "node:assert/strict";
import { passesPurchaseFilter, isPurchaseFilter } from "./purchaseFilter";

const now = Date.parse("2026-12-11T12:00:00Z");

test("any passes everything", () => {
  assert.equal(passesPurchaseFilter(undefined, "any", "", now), true);
  assert.equal(passesPurchaseFilter("2026-01-01T00:00:00Z", "any", "", now), true);
});

test("never keeps only pairs without a purchase", () => {
  assert.equal(passesPurchaseFilter(undefined, "never", "", now), true);
  assert.equal(passesPurchaseFilter("2026-12-01T00:00:00Z", "never", "", now), false);
});

test("bought7 / bought30 windows", () => {
  assert.equal(passesPurchaseFilter("2026-12-06T00:00:00Z", "bought7", "", now), true);
  assert.equal(passesPurchaseFilter("2026-12-01T00:00:00Z", "bought7", "", now), false);
  assert.equal(passesPurchaseFilter("2026-12-01T00:00:00Z", "bought30", "", now), true);
  assert.equal(passesPurchaseFilter("2026-10-01T00:00:00Z", "bought30", "", now), false);
  assert.equal(passesPurchaseFilter(undefined, "bought30", "", now), false);
});

test("notSince: bought, but nothing on or after the day", () => {
  assert.equal(passesPurchaseFilter("2026-11-30T23:00:00Z", "notSince", "2026-12-01", now), true);
  assert.equal(passesPurchaseFilter("2026-12-01T00:00:00Z", "notSince", "2026-12-01", now), false);
  assert.equal(passesPurchaseFilter(undefined, "notSince", "2026-12-01", now), false);
  // no date yet → every bought row
  assert.equal(passesPurchaseFilter("2026-12-05T00:00:00Z", "notSince", "", now), true);
});

test("isPurchaseFilter", () => {
  assert.equal(isPurchaseFilter("bought7"), true);
  assert.equal(isPurchaseFilter("x"), false);
});
