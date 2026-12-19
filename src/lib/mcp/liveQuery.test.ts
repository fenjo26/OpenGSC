// query_gsc_live arguments. The bugs this pins: the tool knew only `days`, so a caller's
// startDate/endDate was dropped and the last 28 days came back instead; and the generative AI
// scope must refuse `query` itself, because Google publishes no query breakdown for it.
import { test } from "node:test";
import assert from "node:assert/strict";

import { explicitRange, liveScope } from "./liveQuery";

test("no dates means the days lookback applies", () => {
  assert.equal(explicitRange(undefined, undefined), null);
  assert.equal(explicitRange("", null), null);
});

test("an explicit range is kept as asked, both ends included", () => {
  assert.deepEqual(explicitRange("2026-11-01", "2026-12-08"), { startDate: "2026-11-01", endDate: "2026-12-08", days: 38 });
  assert.deepEqual(explicitRange(" 2026-12-08 ", "2026-12-08"), { startDate: "2026-12-08", endDate: "2026-12-08", days: 1 });
});

test("a half range, a malformed day or a reversed range is refused", () => {
  assert.throws(() => explicitRange("2026-11-01", undefined), /both startDate and endDate/);
  assert.throws(() => explicitRange(undefined, "2026-11-01"), /both startDate and endDate/);
  assert.throws(() => explicitRange("2026-02-30", "2026-03-01"), /YYYY-MM-DD/);
  assert.throws(() => explicitRange("01/11/2026", "2026-12-08"), /YYYY-MM-DD/);
  assert.throws(() => explicitRange("2026-12-08", "2026-11-01"), /after endDate/);
});

test("no scope means overall performance, nothing sent", () => {
  assert.equal(liveScope(undefined, ["query"]), undefined);
  assert.equal(liveScope("", ["country"]), undefined);
});

test("generativeAi is passed through as written", () => {
  assert.equal(liveScope("generativeAi", ["date"]), "generativeAi");
  assert.equal(liveScope("generativeAi", ["page", "country", "device"]), "generativeAi");
});

test("generativeAi refuses the query dimension with a reason", () => {
  assert.throws(() => liveScope("generativeAi", ["date", "query"]), /no query/);
});

test("an unknown scope is refused rather than guessed", () => {
  assert.throws(() => liveScope("GENERATIVE_AI", ["date"]), /Unknown scope/);
  assert.throws(() => liveScope("ai", ["date"]), /Unknown scope/);
});
