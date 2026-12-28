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
/** A colour scheme with a light and a dark half; "opengsc" is the app's own (no data-skin). */
export type Skin = "opengsc" | "orbitra" | "cobalt" | "indigo" | "canary" | "parchment" | "forest" | "neon" | "terminal" | "aurora";

export interface Appearance {
  skin: Skin;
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


/**
 * The schemes, in the order the settings page shows them. Thumb colours are [page, card, accent,
 * text] for each half — kept in step with the [data-skin] blocks in globals.css (generated from
 * Orbitra's index.css). "decor" marks the two with an effect of their own.
 */
export const SKINS: { id: Skin; decor?: boolean }[] = [
  { id: "opengsc" }, { id: "orbitra" }, { id: "cobalt" }, { id: "indigo" }, { id: "canary" },
  { id: "parchment" }, { id: "forest" }, { id: "neon" }, { id: "terminal", decor: true }, { id: "aurora", decor: true },
];
export const SKIN_THUMBS: Record<Skin, { light: string[]; dark: string[] }> = {
  opengsc: { light: ["#f5f5f7", "#ffffff", "#0066cc", "#1d1d1f"], dark: ["#000000", "#1c1c1e", "#2997ff", "#f5f5f7"] },
  orbitra: { light: ["#f4f5f7", "#ffffff", "#f05a3e", "#111111"], dark: ["#121417", "#1a1d21", "#f05a3e", "#f5f5f5"] },
  cobalt: { light: ["#f3f3f3", "#ffffff", "#0070d1", "#000000"], dark: ["#000000", "#121314", "#0070d1", "#ffffff"] },
  indigo: { light: ["#f2f3f5", "#ffffff", "#5865f2", "#1e1f22"], dark: ["#0a0d3a", "#1e2353", "#5865f2", "#ffffff"] },
  canary: { light: ["#f7f8fa", "#ffffff", "#1c1c1e", "#1c1c1e"], dark: ["#161719", "#1c1c1e", "#ffd02f", "#ffffff"] },
  parchment: { light: ["#f3f0ee", "#fcfbfa", "#141413", "#141413"], dark: ["#141413", "#1e1e1d", "#fcfbfa", "#f3f0ee"] },
  forest: { light: ["#f4f7f6", "#ffffff", "#114d32", "#1a1a1a"], dark: ["#0b1310", "#111c17", "#3ccf86", "#e4efe8"] },
  neon: { light: ["#f6f7f2", "#ffffff", "#4d8a0c", "#050505"], dark: ["#000000", "#121212", "#a3e635", "#ffffff"] },
  terminal: { light: ["#eef3ed", "#f9fbf8", "#0b7f43", "#0c2116"], dark: ["#05070a", "#0a0e13", "#35f08a", "#cfe9da"] },
  aurora: { light: ["#f2f6fc", "#ffffff", "#0277b6", "#0d1a2e"], dark: ["#070b18", "#0c1224", "#7dd3fc", "#e6edf7"] },
};
const SKIN_IDS = new Set<string>(SKINS.map(x => x.id));

type MetricSet = Record<MetricKey, string>;
/**
 * Each skin's own metric colours (palette "standard"), as Orbitra does it: clicks — the line
 * everyone reads first — takes the skin's accent, and the other three come from Orbitra's fixed
 * chart set (purple, sky blue, green, amber), skipping whichever would blend into that accent. Mirrored in globals.css ([data-skin] blocks; a unit test
 * keeps the two in step). The colour-blind palette and per-metric picks both win over these.
 */
export const SKIN_METRICS: Record<Exclude<Skin, "opengsc">, { light: MetricSet; dark: MetricSet }> = {
  orbitra: {
    light: { clicks: "#f05a3e", impressions: "#8b5cf6", ctr: "#10b981", position: "#0ea5e9" },
    dark:  { clicks: "#f05a3e", impressions: "#8b5cf6", ctr: "#10b981", position: "#0ea5e9" },
  },
  cobalt: {
    light: { clicks: "#0070d1", impressions: "#8b5cf6", ctr: "#10b981", position: "#f59e0b" },
    dark:  { clicks: "#0070d1", impressions: "#8b5cf6", ctr: "#10b981", position: "#f59e0b" },
  },
  indigo: {
    light: { clicks: "#5865f2", impressions: "#0ea5e9", ctr: "#10b981", position: "#f59e0b" },
    dark:  { clicks: "#5865f2", impressions: "#0ea5e9", ctr: "#35ed7e", position: "#f59e0b" },
  },
  canary: {
    light: { clicks: "#1c1c1e", impressions: "#8b5cf6", ctr: "#10b981", position: "#0ea5e9" },
    dark:  { clicks: "#ffd02f", impressions: "#8b5cf6", ctr: "#00b473", position: "#0ea5e9" },
  },
  parchment: {
    light: { clicks: "#141413", impressions: "#8b5cf6", ctr: "#10b981", position: "#f59e0b" },
    dark:  { clicks: "#fcfbfa", impressions: "#8b5cf6", ctr: "#10b981", position: "#f59e0b" },
  },
  forest: {
    light: { clicks: "#114d32", impressions: "#8b5cf6", ctr: "#0ea5e9", position: "#f59e0b" },
    dark:  { clicks: "#3ccf86", impressions: "#8b5cf6", ctr: "#0ea5e9", position: "#f59e0b" },
  },
  neon: {
    light: { clicks: "#4d8a0c", impressions: "#8b5cf6", ctr: "#0ea5e9", position: "#f59e0b" },
    dark:  { clicks: "#a3e635", impressions: "#8b5cf6", ctr: "#0ea5e9", position: "#f59e0b" },
  },
  terminal: {
    light: { clicks: "#0b7f43", impressions: "#8b5cf6", ctr: "#0ea5e9", position: "#f59e0b" },
    dark:  { clicks: "#35f08a", impressions: "#8b5cf6", ctr: "#0ea5e9", position: "#f59e0b" },
  },
  aurora: {
    light: { clicks: "#0277b6", impressions: "#8b5cf6", ctr: "#10b981", position: "#f59e0b" },
    dark:  { clicks: "#7dd3fc", impressions: "#8b5cf6", ctr: "#34d399", position: "#f59e0b" },
  },
};

/** The metric colours a skin + palette + mode resolves to (before per-metric picks). */
export function metricColors(skin: Skin, palette: Palette, dark: boolean): MetricSet {
  const half = dark ? "dark" : "light";
  if (palette === "cvd" || skin === "opengsc") return PALETTES[palette][half];
  return SKIN_METRICS[skin][half];
}

export const STORAGE_KEY = "opengsc_appearance";
export const DEFAULT_APPEARANCE: Appearance = { skin: "opengsc", palette: "standard", colors: {} };

const HEX = /^#[0-9a-f]{6}$/i;

/** Anything that is not a known palette or a #rrggbb for a known metric is dropped. */
export function sanitizeAppearance(input: unknown): Appearance {
  const out: Appearance = { skin: "opengsc", palette: "standard", colors: {} };
  if (!input || typeof input !== "object") return out;
  const o = input as { skin?: unknown; palette?: unknown; colors?: unknown };
  if (typeof o.skin === "string" && SKIN_IDS.has(o.skin)) out.skin = o.skin as Skin;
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
  if (a.skin === "opengsc") el.removeAttribute("data-skin");
  else el.setAttribute("data-skin", a.skin);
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
 * Inline <head> script: theme, skin and palette before the first paint, so a colour-blind user
 * never sees a flash of red and green. Mirrors ThemeContext ("theme" key: dark / light / auto, dark by default)
 * and applyAppearance(); written defensively because it runs before any of our code.
 */
export const APPEARANCE_BOOT_SCRIPT = `(function(){try{var d=document.documentElement;
var th=localStorage.getItem("theme");if(th==="auto")th=window.matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light";
d.setAttribute("data-theme",th==="light"?"light":"dark");
var a=JSON.parse(localStorage.getItem("${STORAGE_KEY}")||"null")||{};
d.setAttribute("data-palette",a.palette==="cvd"?"cvd":"standard");
if(typeof a.skin==="string"&&${JSON.stringify(SKINS.map(x=>x.id).filter(x=>x!=="opengsc"))}.indexOf(a.skin)>=0)d.setAttribute("data-skin",a.skin);
var c=a.colors||{},k=["clicks","impressions","ctr","position"];
for(var i=0;i<k.length;i++){var v=c[k[i]];if(typeof v==="string"&&/^#[0-9a-f]{6}$/i.test(v))d.style.setProperty("--metric-"+k[i],v);}
}catch(e){}})();`;
