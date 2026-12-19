import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { APPEARANCE_BOOT_SCRIPT, SKINS, SKIN_METRICS, metricColors, sanitizeAppearance, tint, MV } from "./appearance";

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

test("globals.css carries every skin's metric colours exactly as SKIN_METRICS defines them", () => {
  const css = readFileSync(path.join(__dirname, "../app/globals.css"), "utf8");
  for (const [skin, halves] of Object.entries(SKIN_METRICS)) {
    for (const half of ["light", "dark"] as const) {
      const sel = half === "light" ? `[data-skin="${skin}"]` : `[data-theme="dark"][data-skin="${skin}"]`;
      const v = halves[half];
      const line = `${sel} { --metric-clicks: ${v.clicks}; --metric-impressions: ${v.impressions}; --metric-ctr: ${v.ctr}; --metric-position: ${v.position}; }`;
      assert.ok(css.includes(line), `${skin} ${half} out of step with globals.css`);
    }
  }
});

test("metricColors: the colour-blind palette beats the skin, the default skin keeps the standard set", () => {
  assert.equal(metricColors("terminal", "cvd", true).clicks, "#56b4e9");
  assert.equal(metricColors("opengsc", "standard", false).clicks, "#3b82f6");
  assert.equal(metricColors("orbitra", "standard", true).clicks, "#f05a3e");
});
