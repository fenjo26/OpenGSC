import { test } from "node:test";
import assert from "node:assert/strict";
import {
  aiRequestBody, cleanAiRows, clampAiStart, creatorPlatform, creatorLabel, isCreatorProfile,
  parseAiType, pctChange, share, beforeHistory, AI_HISTORY_START,
} from "./aiPerformance";

test("request body: scope, type, byProperty only where Google takes it", () => {
  const web = aiRequestBody({ startDate: "2026-06-01", endDate: "2026-06-30", type: "web" });
  assert.equal(web.scope, "generativeAi");
  assert.equal(web.type, "web");
  assert.deepEqual(web.dimensions, ["date"]);
  assert.equal(web.aggregationType, "byProperty");
  assert.equal(web.dataState, "all");
  assert.equal("searchType" in web, false);

  const page = aiRequestBody({ startDate: "2026-06-01", endDate: "2026-06-30", type: "web", dimension: "page" });
  assert.deepEqual(page.dimensions, ["date", "page"]);
  assert.equal("aggregationType" in page, false);

  const discover = aiRequestBody({ startDate: "2026-06-01", endDate: "2026-06-30", type: "discover" });
  assert.equal("aggregationType" in discover, false);

  const overall = aiRequestBody({ startDate: "2026-06-01", endDate: "2026-06-30", type: "webMultimodal", scope: "overall", startRow: 25000 });
  assert.equal(overall.scope, "overall");
  assert.equal(overall.startRow, 25000);
});

test("cleanAiRows drops Discover's all-zero placeholder and rows without a date", () => {
  const rows = cleanAiRows([
    { keys: ["2026-06-01"], clicks: 0, impressions: 0 },
    { keys: ["2026-06-02"], clicks: 3, impressions: 40 },
    { keys: ["2026-06-03", "https://a.com/x"], clicks: 0, impressions: 5 },
    { keys: [], clicks: 9, impressions: 9 },
  ]);
  assert.deepEqual(rows, [
    { date: "2026-06-02", key: "", clicks: 3, impressions: 40 },
    { date: "2026-06-03", key: "https://a.com/x", clicks: 0, impressions: 5 },
  ]);
  assert.deepEqual(cleanAiRows(undefined), []);
});

test("history start clamps requests and flags windows", () => {
  assert.equal(clampAiStart("2026-01-01"), AI_HISTORY_START);
  assert.equal(clampAiStart("2026-07-01"), "2026-07-01");
  assert.equal(beforeHistory({ start: new Date("2026-05-10T00:00:00Z"), end: new Date("2026-06-01T00:00:00Z") }), true);
  assert.equal(beforeHistory({ start: new Date("2026-06-10T00:00:00Z"), end: new Date("2026-07-01T00:00:00Z") }), false);
});

test("creator profiles", () => {
  assert.equal(isCreatorProfile("sc-creator-profile:youtube.com/@chan"), true);
  assert.equal(isCreatorProfile("sc-domain:example.com"), false);
  assert.equal(isCreatorProfile(null), false);
  assert.equal(creatorPlatform("sc-creator-profile:youtube.com/@chan"), "youtube");
  assert.equal(creatorPlatform("sc-creator-profile:https://www.instagram.com/me/"), "instagram");
  assert.equal(creatorPlatform("sc-creator-profile:tiktok.com/@me"), "tiktok");
  assert.equal(creatorPlatform("sc-creator-profile:x.com/me"), "x");
  assert.equal(creatorPlatform("sc-creator-profile:twitter.com/me"), "x");
  assert.equal(creatorLabel("sc-creator-profile:https://www.instagram.com/me/"), "www.instagram.com/me");
});

test("parseAiType, pctChange, share", () => {
  assert.equal(parseAiType("discover"), "discover");
  assert.equal(parseAiType("image"), "web");
  assert.equal(parseAiType(null), "web");
  assert.equal(pctChange(150, 100), 50);
  assert.equal(pctChange(5, 0), null);
  assert.equal(share(1, 3), 33.3);
  assert.equal(share(1, 0), null);
});
