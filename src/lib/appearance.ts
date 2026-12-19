// Appearance: the colours of the four Search Console metrics and of "better / worse".
//
// Every chart, chip and column header reads these through CSS custom properties
// (--metric-clicks … --trend-down, defined in globals.css), never through a hex written into a
// component. That is what lets one switch repaint the whole app without a reload:
//
//   • palette "standard" — the app's own blue / purple / green / amber;
//   • palette "cvd"      — Okabe–Ito, eight colours chosen to stay apart under the common forms of
//                          colour blindness. Better / worse turns from green / red (the one pair
//                          deuteranopes and protanopes cannot tell apart) into blue / vermillion,
//                          and the CTR and position lines get their own dash pattern, so no line
//                          is told apart by hue alone;
//   • per-metric overrides — any #rrggbb the user picks, painted inline on <html> over either.
//
// Stored in localStorage like the dark/light switch: it is a property of this screen and of the
// eyes in front of it, not of the workspace. APPEARANCE_BOOT_SCRIPT applies it before first paint.

export type MetricKey = "clicks" | "impressions" | "ctr" | "position";
export type Palette = "standard" | "cvd";

export interface Appearance {
  palette: Palette;
  /** Per-metric overrides, #rrggbb. Absent = the palette's own colour. */
  colors: Partial<Record<MetricKey, string>>;
}

export const METRIC_KEYS: readonly MetricKey[] = ["clicks", "impressions", "ctr", "position"];

/** CSS values for components: `stroke={MV.clicks}` repaints when the palette changes. */
export const MV: Record<MetricKey, string> = {
  clicks:      "var(--metric-clicks)",
  impressions: "var(--metric-impressions)",
  ctr:         "var(--metric-ctr)",
  position:    "var(--metric-position)",
};

/** Better / worse / unchanged. Green and red in the standard palette, blue and vermillion in "cvd". */
export const TREND = {
  up:   "var(--trend-up)",
  down: "var(--trend-down)",
  flat: "var(--trend-flat)",
} as const;

/** A translucent wash of a colour — `${hex}1A` does not work once the colour is a var(). */
export const tint = (color: string, percent: number) =>
  `color-mix(in srgb, ${color} ${percent}%, transparent)`;

/** The class that gives a chart line its palette dash pattern (see globals.css). */
export const metricLineClass = (m: MetricKey) => `metric-line metric-line-${m}`;

// Kept in step with globals.css — the settings page shows them as swatches and seeds the pickers.
export const PALETTES: Record<Palette, { dark: Record<MetricKey, string>; light: Record<MetricKey, string> }> = {
  standard: {
    dark:  { clicks: "#3b82f6", impressions: "#8b5cf6", ctr: "#10b981", position: "#f59e0b" },
    light: { clicks: "#3b82f6", impressions: "#8b5cf6", ctr: "#10b981", position: "#f59e0b" },
  },
  cvd: {
    dark:  { clicks: "#56b4e9", impressions: "#cc79a7", ctr: "#009e73", position: "#e69f00" },
    light: { clicks: "#0072b2", impressions: "#cc79a7", ctr: "#009e73", position: "#e69f00" },
  },
};

/** Quick picks in the colour popover: Okabe–Ito first, then a few saturated extras. */
export const SWATCHES = [
  "#0072b2", "#56b4e9", "#009e73", "#f0e442", "#e69f00", "#d55e00", "#cc79a7", "#999999",
  "#3b82f6", "#8b5cf6", "#10b981", "#f59e0b", "#ef4444", "#ec4899", "#14b8a6", "#a3e635",
];

export const STORAGE_KEY = "opengsc_appearance";
export const DEFAULT_APPEARANCE: Appearance = { palette: "standard", colors: {} };

const HEX = /^#[0-9a-f]{6}$/i;

/** Anything that is not a known palette or a #rrggbb for a known metric is dropped. */
export function sanitizeAppearance(input: unknown): Appearance {
  const out: Appearance = { palette: "standard", colors: {} };
  if (!input || typeof input !== "object") return out;
  const o = input as { palette?: unknown; colors?: unknown };
  if (o.palette === "cvd") out.palette = "cvd";
  if (o.colors && typeof o.colors === "object") {
    for (const m of METRIC_KEYS) {
      const v = (o.colors as Record<string, unknown>)[m];
      if (typeof v === "string" && HEX.test(v)) out.colors[m] = v.toLowerCase();
    }
  }
  return out;
}

export function readAppearance(): Appearance {
  if (typeof window === "undefined") return DEFAULT_APPEARANCE;
  try { return sanitizeAppearance(JSON.parse(localStorage.getItem(STORAGE_KEY) || "null")); }
  catch { return DEFAULT_APPEARANCE; }
}

/** Paint an appearance onto an element (the page root, or a preview box). */
export function applyAppearance(a: Appearance, el: HTMLElement = document.documentElement) {
  el.setAttribute("data-palette", a.palette);
  for (const m of METRIC_KEYS) {
    const c = a.colors[m];
    if (c) el.style.setProperty(`--metric-${m}`, c);
    else el.style.removeProperty(`--metric-${m}`);
  }
}

export function saveAppearance(a: Appearance) {
  const clean = sanitizeAppearance(a);
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(clean)); } catch { /* private mode */ }
  applyAppearance(clean);
}

/**
 * Inline <head> script: theme + appearance before the first paint, so a colour-blind user
 * never sees a flash of red and green. Mirrors ThemeContext ("theme" key, dark by default)
 * and applyAppearance(); written defensively because it runs before any of our code.
 */
export const APPEARANCE_BOOT_SCRIPT = `(function(){try{var d=document.documentElement;
d.setAttribute("data-theme",localStorage.getItem("theme")==="light"?"light":"dark");
var a=JSON.parse(localStorage.getItem("${STORAGE_KEY}")||"null")||{};
d.setAttribute("data-palette",a.palette==="cvd"?"cvd":"standard");
var c=a.colors||{},k=["clicks","impressions","ctr","position"];
for(var i=0;i<k.length;i++){var v=c[k[i]];if(typeof v==="string"&&/^#[0-9a-f]{6}$/i.test(v))d.style.setProperty("--metric-"+k[i],v);}
}catch(e){}})();`;
