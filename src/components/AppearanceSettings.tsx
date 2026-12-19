"use client";

// Settings → Preferences → Appearance: theme, metric palette, per-metric colours and a live
// preview. Every change is applied to the whole app at once (CSS variables on <html>, see
// src/lib/appearance.ts) — the preview exists to show it on a chart that is always at hand,
// and to simulate how that chart reads with each common type of colour blindness.

import { useMemo, useState, useSyncExternalStore } from "react";
import { ComposedChart, Area, Line, ResponsiveContainer, XAxis, YAxis } from "recharts";
import { Check, Eye, Moon, Palette as PaletteIcon, RotateCcw, Sun, SunMoon } from "lucide-react";
import { useLanguage } from "@/lib/i18n/LanguageProvider";
import { useTheme } from "@/lib/ThemeContext";
import {
  type Appearance, type MetricKey, type Palette,
  type Skin, METRIC_KEYS, MV, SKINS, metricColors, SKIN_THUMBS, STORAGE_KEY, SWATCHES, TREND,
  metricLineClass, sanitizeAppearance, saveAppearance, tint,
} from "@/lib/appearance";

// ── Store: localStorage, read without a setState-in-effect round trip ──────────
const EVENT = "opengsc-appearance";
const subscribe = (cb: () => void) => {
  window.addEventListener(EVENT, cb);
  window.addEventListener("storage", cb);
  return () => { window.removeEventListener(EVENT, cb); window.removeEventListener("storage", cb); };
};
const snapshot = () => { try { return localStorage.getItem(STORAGE_KEY) ?? ""; } catch { return ""; } };

function useAppearance(): [Appearance, (a: Appearance) => void] {
  const raw = useSyncExternalStore(subscribe, snapshot, () => "");
  const value = useMemo(() => { try { return sanitizeAppearance(JSON.parse(raw || "null")); } catch { return sanitizeAppearance(null); } }, [raw]);
  const set = (a: Appearance) => { saveAppearance(a); window.dispatchEvent(new Event(EVENT)); };
  return [value, set];
}

// ── Colour-vision simulation (Machado et al. 2009, severity 1.0; linearRGB like feColorMatrix) ─
type Vision = "normal" | "protan" | "deutan" | "tritan" | "achroma";
const VISION_MATRIX: Record<Exclude<Vision, "normal">, string> = {
  protan:  "0.152286 1.052583 -0.204868 0 0  0.114503 0.786281 0.099216 0 0  -0.003882 -0.048116 1.051998 0 0  0 0 0 1 0",
  deutan:  "0.367322 0.860646 -0.227968 0 0  0.280085 0.672501 0.047413 0 0  -0.011820 0.042940 0.968881 0 0  0 0 0 1 0",
  tritan:  "1.255528 -0.076749 -0.178779 0 0  -0.078411 0.930809 0.147602 0 0  0.004733 0.691367 0.303900 0 0  0 0 0 1 0",
  achroma: "0.299 0.587 0.114 0 0  0.299 0.587 0.114 0 0  0.299 0.587 0.114 0 0  0 0 0 1 0",
};

// ── Sample data: 28 days that rise, dip and recover, so every line has a shape ───
const SAMPLE = Array.from({ length: 28 }, (_, i) => {
  const wave = Math.sin(i / 3.2);
  const trend = i / 27;
  return {
    d: i,
    clicks: 40 + trend * 30 + wave * 8,
    impressions: 55 + trend * 22 + Math.cos(i / 4) * 7,
    ctr: 30 + trend * 10 - wave * 6,
    position: 25 - trend * 12 + Math.sin(i / 2.5) * 4,
  };
});

// ── Small pieces ────────────────────────────────────────────────────────────────
const label: React.CSSProperties = { fontSize: "12px", fontWeight: 600, color: "var(--color-text-secondary)", textTransform: "uppercase", letterSpacing: "0.04em", marginBottom: "8px" };
const muted: React.CSSProperties = { fontSize: "12px", color: "var(--color-text-secondary)", lineHeight: 1.5 };

function OptionCard({ on, onClick, children, testId }: { on: boolean; onClick: () => void; children: React.ReactNode; testId?: string }) {
  return (
    <button type="button" onClick={onClick} data-testid={testId} aria-pressed={on}
      style={{
        position: "relative", flex: "1 1 0", minWidth: "150px", textAlign: "left", cursor: "pointer",
        padding: "12px", borderRadius: "12px", background: on ? tint("var(--color-accent-blue)", 8) : "var(--color-card)",
        border: `1.5px solid ${on ? "var(--color-accent-blue)" : "var(--color-border)"}`, color: "var(--color-text-primary)",
        transition: "border-color 0.15s, background 0.15s",
      }}>
      {on && (
        <span style={{ position: "absolute", top: 8, right: 8, width: 18, height: 18, borderRadius: "50%", background: "var(--color-accent-blue)", display: "inline-flex", alignItems: "center", justifyContent: "center" }}>
          <Check size={12} color="var(--color-on-accent)" strokeWidth={3} />
        </span>
      )}
      {children}
    </button>
  );
}

/** A miniature app window: [page, card, accent, text] of one half of a skin. */
function MiniWindow({ c, bars = true, metrics }: { c: string[]; bars?: boolean; metrics?: string[] }) {
  const [page, card, accent, text] = c;
  return (
    <div style={{ flex: 1, height: "100%", background: page, padding: 5, display: "flex", gap: 4 }}>
      <div style={{ width: 10, borderRadius: 3, background: card }} />
      <div style={{ flex: 1, borderRadius: 4, background: card, padding: 5, display: "flex", flexDirection: "column", gap: 4 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
          <span style={{ width: 18, height: 6, borderRadius: 3, background: accent }} />
          <span style={{ flex: 1, height: 3, borderRadius: 2, background: text, opacity: 0.35 }} />
        </div>
        {bars && (
          <div style={{ flex: 1, display: "flex", alignItems: "flex-end", gap: 2 }}>
            {(metrics ?? [MV.clicks, MV.impressions, MV.ctr, MV.position]).map((m, i) => (
              <div key={i} style={{ flex: 1, height: `${35 + i * 15}%`, borderRadius: 2, background: m, opacity: 0.85 }} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/** The day/night cards: the current skin's light or dark half. */
function ThemeThumb({ skin, dark }: { skin: Skin; dark: boolean }) {
  return (
    <div style={{ height: 64, borderRadius: 8, overflow: "hidden", border: "1px solid var(--color-border)", display: "flex", marginBottom: 10 }}>
      <MiniWindow c={SKIN_THUMBS[skin][dark ? "dark" : "light"]} />
    </div>
  );
}

/** "Auto": both halves, light on the left — the system picks one at any given moment. */
function AutoThumb({ skin }: { skin: Skin }) {
  return (
    <div style={{ height: 64, borderRadius: 8, overflow: "hidden", border: "1px solid var(--color-border)", display: "flex", marginBottom: 10 }}>
      <MiniWindow c={SKIN_THUMBS[skin].light} />
      <MiniWindow c={SKIN_THUMBS[skin].dark} />
    </div>
  );
}

function TrendChip({ up, text }: { up: boolean; text: string }) {
  const c = up ? TREND.up : TREND.down;
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 3, fontSize: "11px", fontWeight: 600, padding: "2px 7px", borderRadius: 999, color: c, background: tint(c, 14) }}>
      {up ? "▲" : "▼"} {text}
    </span>
  );
}

// ── The section ─────────────────────────────────────────────────────────────────
export default function AppearanceSettings() {
  const { t } = useLanguage();
  const { dark, mode, setMode } = useTheme();
  const [appearance, setAppearance] = useAppearance();
  const [openPicker, setOpenPicker] = useState<MetricKey | null>(null);
  const [vision, setVision] = useState<Vision>("normal");

  const names: Record<MetricKey, string> = { clicks: t("clicks"), impressions: t("impressions"), ctr: "CTR", position: t("avgPosition") };
  const paletteColor = (p: Palette, m: MetricKey) => metricColors(appearance.skin, p, dark)[m];
  const effective = (m: MetricKey) => appearance.colors[m] ?? paletteColor(appearance.palette, m);
  const hasCustom = METRIC_KEYS.some(m => appearance.colors[m]);

  const pickPalette = (p: Palette) => { setAppearance({ ...appearance, palette: p, colors: {} }); setOpenPicker(null); };
  const pickSkin = (skin: Skin) => setAppearance({ ...appearance, skin });
  /** A theme card's bars: that skin's own metric colours (the colour-blind palette when it is on). */
  const skinBars = (skin: Skin, isDark: boolean) => {
    const set = metricColors(skin, appearance.palette, isDark);
    return METRIC_KEYS.map(m => set[m]);
  };
  const pickColor = (m: MetricKey, hex: string | null) => {
    const colors = { ...appearance.colors };
    if (hex) colors[m] = hex; else delete colors[m];
    setAppearance({ ...appearance, colors });
  };

  const visions: [Vision, string][] = [
    ["normal", t("appearanceVisionNormal")], ["protan", t("appearanceVisionProtan")], ["deutan", t("appearanceVisionDeutan")],
    ["tritan", t("appearanceVisionTritan")], ["achroma", t("appearanceVisionAchroma")],
  ];

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "22px" }}>
      {/* ── Themes: each a light + dark pair; the night-mode switch keeps the scheme ── */}
      <div>
        <div style={label}>{t("appearanceTheme")}</div>
        <div style={{ ...muted, marginTop: -4, marginBottom: 10 }}>{t("appearanceThemeHint")}</div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(175px, 1fr))", gap: "10px" }}>
          {SKINS.map(({ id, decor }) => (
            <OptionCard key={id} on={appearance.skin === id} onClick={() => pickSkin(id)} testId={`appearance-skin-${id}`}>
              <div style={{ height: 58, borderRadius: 8, overflow: "hidden", border: "1px solid var(--color-border)", display: "flex", marginBottom: 8 }}>
                <MiniWindow c={SKIN_THUMBS[id].light} metrics={skinBars(id, false)} />
                <MiniWindow c={SKIN_THUMBS[id].dark} metrics={skinBars(id, true)} />
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: "13px", fontWeight: 600, paddingRight: 18 }}>
                <span style={{ width: 9, height: 9, borderRadius: "50%", background: SKIN_THUMBS[id][dark ? "dark" : "light"][2], border: "1px solid var(--color-border)", flexShrink: 0 }} />
                {t(`skin_${id}`)}
                {decor && <span style={{ fontSize: "10px", fontWeight: 600, padding: "1px 6px", borderRadius: 999, background: tint("var(--color-accent-blue)", 14), color: "var(--color-accent-blue)" }}>{t("appearanceEffects")}</span>}
              </div>
              <div style={{ ...muted, fontSize: "11px", marginTop: 3 }}>{t(`skin_${id}_desc`)}</div>
            </OptionCard>
          ))}
        </div>
      </div>

    <div className="appearance-grid" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", gap: "20px", alignItems: "start" }}>
      {/* ── Controls ── */}
      <div style={{ display: "flex", flexDirection: "column", gap: "18px", minWidth: 0 }}>
        <div>
          <div style={label}>{t("appearanceMode")}</div>
          <div style={{ display: "flex", gap: "10px", flexWrap: "wrap" }}>
            {([["dark", t("appearanceDark"), <Moon key="m" size={14} />], ["light", t("appearanceLight"), <Sun key="s" size={14} />], ["auto", t("appearanceAuto"), <SunMoon key="a" size={14} />]] as const).map(([m, name, icon]) => (
              <OptionCard key={m} on={mode === m} onClick={() => setMode(m)} testId={`appearance-theme-${m}`}>
                {m === "auto" ? <AutoThumb skin={appearance.skin} /> : <ThemeThumb skin={appearance.skin} dark={m === "dark"} />}
                <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: "13px", fontWeight: 600 }}>{icon}{name}</span>
                {m === "auto" && (
                  <div style={{ ...muted, fontSize: "11px", marginTop: 3 }}>
                    {t("appearanceAutoHint")} · {dark ? t("appearanceDark") : t("appearanceLight")}
                  </div>
                )}
              </OptionCard>
            ))}
          </div>
        </div>

        <div>
          <div style={label}>{t("appearancePalette")}</div>
          <div style={{ display: "flex", gap: "10px", flexWrap: "wrap" }}>
            {(["standard", "cvd"] as const).map(p => {
              const up = p === "cvd" ? (dark ? "#56b4e9" : "#0072b2") : "#10b981";
              const down = p === "cvd" ? "#d55e00" : "#ef4444";
              return (
                <OptionCard key={p} on={appearance.palette === p && !hasCustom} onClick={() => pickPalette(p)} testId={`appearance-palette-${p}`}>
                  <div style={{ fontSize: "13px", fontWeight: 600, marginBottom: 8, paddingRight: 22 }}>
                    {p === "cvd" ? t("appearancePaletteCvd") : t("appearancePaletteStandard")}
                  </div>
                  <div style={{ display: "flex", gap: 4, marginBottom: 8 }}>
                    {METRIC_KEYS.map(m => <span key={m} title={names[m]} style={{ flex: 1, height: 14, borderRadius: 4, background: paletteColor(p, m) }} />)}
                  </div>
                  <div style={{ display: "flex", gap: 6, marginBottom: 8, fontSize: "11px", fontWeight: 600 }}>
                    <span style={{ color: up }}>▲ {t("appearanceGrowth")}</span>
                    <span style={{ color: down }}>▼ {t("appearanceDecline")}</span>
                  </div>
                  <div style={{ ...muted, fontSize: "11px" }}>{p === "cvd" ? t("appearancePaletteCvdDesc") : t("appearancePaletteStandardDesc")}</div>
                </OptionCard>
              );
            })}
          </div>
        </div>

        <div>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
            <div style={{ ...label, marginBottom: 4 }}>{t("appearanceMetricColors")}</div>
            <button type="button" onClick={() => { setAppearance({ ...appearance, colors: {} }); setOpenPicker(null); }} disabled={!hasCustom}
              style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: "12px", padding: "4px 10px", borderRadius: 8, cursor: hasCustom ? "pointer" : "default", opacity: hasCustom ? 1 : 0.45, background: "transparent", color: "var(--color-text-secondary)", border: "1px solid var(--color-border)" }}>
              <RotateCcw size={12} /> {t("appearanceResetColors")}
            </button>
          </div>
          <div style={{ ...muted, marginBottom: 10 }}>{t("appearanceMetricColorsHint")}</div>
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {METRIC_KEYS.map(m => {
              const open = openPicker === m;
              const custom = appearance.colors[m];
              return (
                <div key={m} style={{ border: "1px solid var(--color-border)", borderRadius: 10, background: "var(--color-card)" }}>
                  <button type="button" onClick={() => setOpenPicker(open ? null : m)} data-testid={`appearance-color-${m}`}
                    style={{ width: "100%", display: "flex", alignItems: "center", gap: 10, padding: "8px 10px", background: "transparent", border: "none", cursor: "pointer", color: "var(--color-text-primary)" }}>
                    <span style={{ width: 22, height: 22, borderRadius: 6, background: MV[m], border: "1px solid var(--color-border)", flexShrink: 0 }} />
                    <span style={{ fontSize: "13px", fontWeight: 600, flex: 1, textAlign: "left" }}>{names[m]}</span>
                    {custom && <span style={{ fontSize: "11px", color: "var(--color-text-secondary)" }}>{t("appearanceCustom")}</span>}
                    <code style={{ fontSize: "11px", color: "var(--color-text-secondary)" }}>{effective(m)}</code>
                  </button>
                  {open && (
                    <div style={{ padding: "4px 10px 10px", display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
                      {SWATCHES.map(c => (
                        <button key={c} type="button" title={c} onClick={() => pickColor(m, c)}
                          style={{ width: 22, height: 22, borderRadius: 6, background: c, cursor: "pointer", border: effective(m) === c ? "2px solid var(--color-text-primary)" : "1px solid var(--color-border)" }} />
                      ))}
                      <label title={t("appearancePickColor")} style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: "11px", color: "var(--color-text-secondary)", cursor: "pointer", marginLeft: 4 }}>
                        <input type="color" value={effective(m)} onChange={e => pickColor(m, e.target.value)}
                          style={{ width: 26, height: 22, padding: 0, border: "none", background: "transparent", cursor: "pointer" }} />
                        <PaletteIcon size={12} />
                      </label>
                      {custom && (
                        <button type="button" onClick={() => pickColor(m, null)} title={t("appearanceResetColors")}
                          style={{ marginLeft: "auto", display: "inline-flex", alignItems: "center", gap: 4, fontSize: "11px", padding: "3px 8px", borderRadius: 6, cursor: "pointer", background: "transparent", color: "var(--color-text-secondary)", border: "1px solid var(--color-border)" }}>
                          <RotateCcw size={11} />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* ── Preview ── */}
      <div style={{ minWidth: 0, position: "sticky", top: 12 }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginBottom: 8 }}>
          <div style={{ ...label, marginBottom: 0 }}>{t("appearancePreview")}</div>
          <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: "12px", color: "var(--color-text-secondary)" }}>
            <Eye size={13} /> {t("appearanceViewAs")}
            <select value={vision} onChange={e => setVision(e.target.value as Vision)} data-testid="appearance-vision"
              style={{ padding: "4px 8px", borderRadius: 8, border: "1px solid var(--color-border)", background: "var(--color-card)", color: "var(--color-text-primary)", fontSize: "12px" }}>
              {visions.map(([v, name]) => <option key={v} value={v}>{name}</option>)}
            </select>
          </label>
        </div>

        {/* The filters the "view as" select points at. Zero-size, never painted itself. */}
        <svg width="0" height="0" style={{ position: "absolute" }} aria-hidden>
          <defs>
            {(Object.keys(VISION_MATRIX) as (keyof typeof VISION_MATRIX)[]).map(v => (
              <filter key={v} id={`ap-vision-${v}`}><feColorMatrix type="matrix" values={VISION_MATRIX[v]} /></filter>
            ))}
          </defs>
        </svg>

        <div data-testid="appearance-preview"
          style={{ filter: vision === "normal" ? undefined : `url(#ap-vision-${vision})`, background: "var(--color-bg)", border: "1px solid var(--color-border)", borderRadius: 14, padding: 14 }}>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 8, marginBottom: 12 }}>
            {([
              ["clicks", "12.4K", true, "+18%"], ["impressions", "486K", true, "+6%"],
              ["ctr", "2.6%", false, "−0.4"], ["position", "8.3", true, "+1.7"],
            ] as [MetricKey, string, boolean, string][]).map(([m, val, up, delta]) => (
              <div key={m} style={{ background: "var(--color-card)", border: "1px solid var(--color-border)", borderTop: `3px solid ${MV[m]}`, borderRadius: 10, padding: "8px 10px" }}>
                <div style={{ fontSize: "11px", color: MV[m], fontWeight: 700, marginBottom: 2 }}>{names[m]}</div>
                <div style={{ display: "flex", alignItems: "baseline", gap: 6, flexWrap: "wrap" }}>
                  <span style={{ fontSize: "18px", fontWeight: 700, color: "var(--color-text-primary)" }}>{val}</span>
                  <TrendChip up={up} text={delta} />
                </div>
              </div>
            ))}
          </div>

          <div style={{ background: "var(--color-card)", border: "1px solid var(--color-border)", borderRadius: 10, padding: "10px 6px 4px" }}>
            <div style={{ display: "flex", gap: 12, flexWrap: "wrap", padding: "0 6px 6px", fontSize: "11px", color: "var(--color-text-secondary)" }}>
              {METRIC_KEYS.map(m => (
                <span key={m} style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                  <svg width="18" height="6" aria-hidden><line x1="1" y1="3" x2="17" y2="3" stroke={MV[m]} strokeWidth="2.5" className={`${metricLineClass(m)} metric-dash`} /></svg>
                  {names[m]}
                </span>
              ))}
            </div>
            <div style={{ height: 170 }}>
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={SAMPLE} margin={{ top: 4, right: 6, bottom: 0, left: 6 }}>
                  <defs>
                    {(["clicks", "impressions"] as const).map(m => (
                      <linearGradient key={m} id={`ap-g-${m}`} x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor={MV[m]} stopOpacity={0.25} />
                        <stop offset="100%" stopColor={MV[m]} stopOpacity={0} />
                      </linearGradient>
                    ))}
                  </defs>
                  <XAxis dataKey="d" hide />
                  <YAxis hide domain={[0, 90]} />
                  <Area type="monotone" dataKey="impressions" stroke={MV.impressions} strokeWidth={2} fill="url(#ap-g-impressions)" dot={false} isAnimationActive={false} />
                  <Area type="monotone" dataKey="clicks" stroke={MV.clicks} strokeWidth={2} fill="url(#ap-g-clicks)" dot={false} isAnimationActive={false} />
                  <Line className={metricLineClass("ctr")} type="monotone" dataKey="ctr" stroke={MV.ctr} strokeWidth={2} dot={false} isAnimationActive={false} />
                  <Line className={metricLineClass("position")} type="monotone" dataKey="position" stroke={MV.position} strokeWidth={2} dot={false} isAnimationActive={false} />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
        <div style={{ ...muted, fontSize: "11px", marginTop: 8 }}>{vision === "normal" ? t("appearanceSavedLocally") : t("appearanceViewAsHint")}</div>
      </div>
    </div>
    </div>
  );
}
