// Small helpers for the assistant's own strings. The app's t() returns the locale string as it
// is — a `{placeholder}` in it is filled in by the component (see LanguageProvider) — and every
// key the assistant looks up by name (a page's shortcut, a tool's verb) is typed as a string
// there, so the cast lives in one place.
import type en from "@/locales/en.json";

export type T = (key: keyof typeof en) => string;

/** A locale string with its `{placeholders}` filled. A placeholder with no value is left alone. */
export function tr(t: T, key: string, vars: Record<string, string | number> = {}): string {
  const text = t(key as keyof typeof en);
  let emptied = false;
  const filled = text.replace(/\{(\w+)\}/g, (whole: string, name: string) => {
    if (!(name in vars)) return whole;
    const value = String(vars[name]);
    if (value === "") emptied = true;
    return value;
  });
  // An optional piece that was empty ("{action}{target}") must not leave a double space behind.
  return emptied ? filled.replace(/ {2,}/g, " ").replace(/\s+([.,;:!?])/g, "$1") : filled;
}

/** A number the way the interface's language writes it. */
export function formatNumber(n: number, lang: string): string {
  try { return n.toLocaleString(lang === "zh" ? "zh-CN" : lang); } catch { return String(n); }
}

/** A percent change with its sign: "+12.5 %", "−3 %", or an empty string when there is none. */
export function formatPct(pct: number | null): string {
  if (pct === null) return "";
  const rounded = Math.round(pct * 10) / 10;
  return `${rounded > 0 ? "+" : rounded < 0 ? "−" : ""}${Math.abs(rounded)} %`;
}
