import { test } from "node:test";
import assert from "node:assert/strict";
import { APPEARANCE_BOOT_SCRIPT, SKINS, sanitizeAppearance, tint, MV } from "./appearance";

test("sanitizeAppearance keeps a known palette and #rrggbb picks for known metrics only", () => {
  assert.deepEqual(
    sanitizeAppearance({ palette: "cvd", colors: { clicks: "#ABCDEF", ctr: "red", bogus: "#000000", position: "#12345" } }),
    { skin: "opengsc", palette: "cvd", colors: { clicks: "#abcdef" } },
  );
});

test("sanitizeAppearance falls back to the standard palette on anything unexpected", () => {
  assert.deepEqual(sanitizeAppearance(null), { skin: "opengsc", palette: "standard", colors: {} });
  assert.deepEqual(sanitizeAppearance({ palette: "neon" }), { skin: "opengsc", palette: "standard", colors: {} });
  assert.deepEqual(sanitizeAppearance("cvd"), { skin: "opengsc", palette: "standard", colors: {} });
});

test("tint wraps a CSS variable in color-mix rather than appending hex alpha", () => {
  assert.equal(tint(MV.clicks, 12), "color-mix(in srgb, var(--metric-clicks) 12%, transparent)");
});

test("sanitizeAppearance keeps a known skin and drops an unknown one", () => {
  assert.equal(sanitizeAppearance({ skin: "terminal" }).skin, "terminal");
  assert.equal(sanitizeAppearance({ skin: "orbitra", palette: "cvd" }).palette, "cvd");
  assert.equal(sanitizeAppearance({ skin: "custom" }).skin, "opengsc");
});

test("the boot script lists every non-default skin, so a stored skin paints before hydration", () => {
  for (const { id } of SKINS) if (id !== "opengsc") assert.ok(APPEARANCE_BOOT_SCRIPT.includes(`"${id}"`), id);
});
