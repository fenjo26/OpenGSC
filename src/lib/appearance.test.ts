import { test } from "node:test";
import assert from "node:assert/strict";
import { sanitizeAppearance, tint, MV } from "./appearance";

test("sanitizeAppearance keeps a known palette and #rrggbb picks for known metrics only", () => {
  assert.deepEqual(
    sanitizeAppearance({ palette: "cvd", colors: { clicks: "#ABCDEF", ctr: "red", bogus: "#000000", position: "#12345" } }),
    { palette: "cvd", colors: { clicks: "#abcdef" } },
  );
});

test("sanitizeAppearance falls back to the standard palette on anything unexpected", () => {
  assert.deepEqual(sanitizeAppearance(null), { palette: "standard", colors: {} });
  assert.deepEqual(sanitizeAppearance({ palette: "neon" }), { palette: "standard", colors: {} });
  assert.deepEqual(sanitizeAppearance("cvd"), { palette: "standard", colors: {} });
});

test("tint wraps a CSS variable in color-mix rather than appending hex alpha", () => {
  assert.equal(tint(MV.clicks, 12), "color-mix(in srgb, var(--metric-clicks) 12%, transparent)");
});
