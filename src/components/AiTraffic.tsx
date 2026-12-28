"use client";

// Generative AI performance — clicks and impressions Search Console attributes to AI Overviews
// and AI Mode. One component for the portfolio page (/ai-traffic, siteDbId="all") and a site's
// AI tab. Reads /api/gsc/ai-traffic, which reads only the locally synced rows.
//
// Google keeps this data from 2026-05-18, gives no position and refuses query breakdowns — so
// there is no keyword table here, and days before the history start are drawn as a gap with a
// note, never as zero.

import { useEffect, useMemo, useState } from "react";
import { Download, Sparkles } from "lucide-react";
import { ResponsiveContainer, ComposedChart, Area, Line, XAxis, YAxis, Tooltip, CartesianGrid } from "recharts";
import { useLanguage } from "@/lib/i18n/LanguageProvider";
import { chipBtn, ghostBtn, selectStyle, downloadCsv, fileSlug, fmtDay } from "@/components/report/ReportKit";
import { usePersistedState, isGscPeriod } from "@/lib/usePersistedState";

type AiType = "web" | "webMultimodal" | "discover";
const TYPES: AiType[] = ["web", "webMultimodal", "discover"];

interface Totals { clicks: number; impressions: number; ctr: number | null; overallClicks: number; overallImpressions: number; clickShare: number | null; impressionShare: number | null }
interface KeyRow { key: string; clicks: number; impressions: number; ctr: number | null }
interface PageRow extends KeyRow { siteId: string; site: string }
interface SiteRow { siteId: string; url: string; clicks: number; impressions: number; overallClicks: number; clickShare: number | null; prevClicks: number; clicksChange: number | null; impressionsChange: number | null }
interface CreatorRow { id: string; label: string; platform: string; clicks: number; impressions: number; ctr: number | null; prevClicks: number; clicksChange: number | null }
interface Report {
  historyStart: string;
  window: { start: string; end: string; beforeHistory: boolean };
  previous: { start: string; end: string; beforeHistory: boolean } | null;
  totals: Totals;
  prevTotals: Totals | null;
  change: { clicks: number | null; impressions: number | null; ctr: number | null };
  daily: { date: string; clicks: number | null; impressions: number | null; overallClicks: number | null }[];
  pages: PageRow[];
  countries: KeyRow[];
  devices: KeyRow[];
  lastSyncedDay: string | null;
  sites?: SiteRow[];
  creators?: CreatorRow[];
}

const PERIODS = ["7d", "28d", "3m", "6m", "12m"] as const;
const PERIOD_LABEL = { "7d": "period7d", "28d": "period28d", "3m": "period3m", "6m": "period6m", "12m": "period12m" } as const;
const PLATFORM: Record<string, string> = { youtube: "YouTube", instagram: "Instagram", tiktok: "TikTok", x: "X" };

const fmt = (n: number) => n.toLocaleString();
const csvCell = (v: unknown) => {
  const s = v == null ? "" : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const toCsv = (head: string[], rows: unknown[][]) => [head, ...rows].map(r => r.map(csvCell).join(",")).join("\n");

function Delta({ v, suffix = "%" }: { v: number | null; suffix?: string }) {
  if (v == null) return <span style={{ color: "var(--color-text-tertiary)" }}>—</span>;
  const color = v > 0 ? "#10B981" : v < 0 ? "#EF4444" : "var(--color-text-secondary)";
  return <span style={{ color, fontWeight: 600 }}>{v > 0 ? "+" : ""}{v}{suffix}</span>;
}

const card: React.CSSProperties = { background: "var(--color-card)", border: "1px solid var(--color-border)", borderRadius: 10, padding: "12px 14px" };

function Section({ title, onCsv, children }: { title: string; onCsv?: () => void; children: React.ReactNode }) {
  return (
    <div style={{ ...card, padding: 0, overflow: "hidden" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "10px 12px", borderBottom: "1px solid var(--color-border)" }}>
        <span style={{ fontSize: 13, fontWeight: 600 }}>{title}</span>
        {onCsv && <button style={ghostBtn} onClick={onCsv}><Download size={12} /> CSV</button>}
      </div>
      <div style={{ overflowX: "auto" }}>{children}</div>
    </div>
  );
}

export default function AiTraffic({ siteDbId, domain, period: periodProp, onPeriodChange, start, end }: {
  siteDbId: string;
  domain?: string;
  /** The site page's window; when absent the component offers its own period selector. */
  period?: string;
  /** With a controlled period: lets the selector here move the owner's window too. */
  onPeriodChange?: (p: string) => void;
  start?: string;
  end?: string;
}) {
  const { t } = useLanguage();
  const portfolio = siteDbId === "all";
  const [ownPeriod, setOwnPeriod] = usePersistedState<string>("gsc_ai_period", "28d", v => isGscPeriod(v) && v !== "custom");
  const period = periodProp ?? ownPeriod;
  const [type, setType] = usePersistedState<AiType>("gsc_ai_type", "web", v => typeof v === "string" && (TYPES as string[]).includes(v));
  const [data, setData] = useState<Report | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pageLimit, setPageLimit] = useState(25);

  useEffect(() => {
    let alive = true;
    setLoading(true); setError(null);
    const q = new URLSearchParams({ siteId: siteDbId, period, type });
    if (period === "custom" && start && end) { q.set("start", start); q.set("end", end); }
    fetch(`/api/gsc/ai-traffic?${q}`)
      .then(async r => { if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || `HTTP ${r.status}`); return r.json(); })
      .then(d => { if (alive) setData(d); })
      .catch(e => { if (alive) { setData(null); setError(String(e.message || e)); } })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [siteDbId, period, start, end, type]);

  const slug = fileSlug(portfolio ? "portfolio" : domain || siteDbId);
  const stamp = data ? `${data.window.start}_${data.window.end}` : "";
  const exportCsv = (name: string, head: string[], rows: unknown[][]) => downloadCsv(`ai-${name}-${slug}-${type}-${stamp}.csv`, toCsv(head, rows));

  const chart = useMemo(() => (data?.daily ?? []).map(d => ({ ...d, label: fmtDay(d.date) })), [data]);
  const noData = !!data && data.lastSyncedDay === null;

  const th: React.CSSProperties = { textAlign: "left", padding: "7px 10px", fontSize: 11, fontWeight: 600, color: "var(--color-text-secondary)", borderBottom: "1px solid var(--color-border)", whiteSpace: "nowrap" };
  const thR: React.CSSProperties = { ...th, textAlign: "right" };
  const td: React.CSSProperties = { padding: "6px 10px", fontSize: 12, borderBottom: "1px solid var(--color-border)", color: "var(--color-text-primary)" };
  const tdR: React.CSSProperties = { ...td, textAlign: "right", fontVariantNumeric: "tabular-nums" };

  const kpi = (label: string, value: string, delta?: React.ReactNode, hint?: string) => (
    <div style={card} title={hint}>
      <div style={{ fontSize: 11, color: "var(--color-text-secondary)", marginBottom: 4 }}>{label}</div>
      <div style={{ fontSize: 20, fontWeight: 700, letterSpacing: "-0.02em" }}>{value}</div>
      {delta !== undefined && <div style={{ fontSize: 11, marginTop: 2 }}>{delta}</div>}
    </div>
  );

  const keyTable = (rows: KeyRow[], keyLabel: string, name: string) => (
    <Section title={keyLabel} onCsv={rows.length ? () => exportCsv(name, [keyLabel, "clicks", "impressions", "ctr"], rows.map(r => [r.key, r.clicks, r.impressions, r.ctr ?? ""])) : undefined}>
      <table style={{ width: "100%", borderCollapse: "collapse" }}>
        <thead><tr><th style={th}>{keyLabel}</th><th style={thR}>{t("clicks")}</th><th style={thR}>{t("impressions")}</th><th style={thR}>CTR</th></tr></thead>
        <tbody>
          {rows.slice(0, 15).map(r => (
            <tr key={r.key}><td style={td}>{name === "countries" ? r.key.toUpperCase() : r.key}</td><td style={tdR}>{fmt(r.clicks)}</td><td style={tdR}>{fmt(r.impressions)}</td><td style={tdR}>{r.ctr == null ? "—" : `${r.ctr}%`}</td></tr>
          ))}
          {rows.length === 0 && <tr><td style={{ ...td, color: "var(--color-text-tertiary)" }} colSpan={4}>{t("aitNoRows")}</td></tr>}
        </tbody>
      </table>
    </Section>
  );

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      {/* Controls */}
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        {TYPES.map(tp => (
          <button key={tp} style={chipBtn(type === tp, "#A855F7")} onClick={() => setType(tp)}>
            {tp === "web" ? t("aitTypeWeb") : tp === "webMultimodal" ? t("aitTypeMultimodal") : t("aitTypeDiscover")}
          </button>
        ))}
        {(periodProp === undefined || onPeriodChange) && (
          <select style={selectStyle} value={period} onChange={e => (onPeriodChange ?? setOwnPeriod)(e.target.value)}>
            {/* A window the site page picked elsewhere (custom, ytd, …) stays selectable as itself. */}
            {!(PERIODS as readonly string[]).includes(period) && <option value={period}>{period === "custom" && start && end ? `${start} – ${end}` : period}</option>}
            {PERIODS.map(p => <option key={p} value={p}>{t(PERIOD_LABEL[p])}</option>)}
          </select>
        )}
        {data && (
          <span style={{ fontSize: 12, color: "var(--color-text-secondary)" }}>
            {fmtDay(data.window.start)} – {fmtDay(data.window.end)}
            {data.previous && <> · {t("aitVs")} {fmtDay(data.previous.start)} – {fmtDay(data.previous.end)}</>}
          </span>
        )}
      </div>

      {(data?.window.beforeHistory || data?.previous?.beforeHistory) && (
        <div style={{ fontSize: 12, color: "var(--color-text-secondary)", background: "rgba(168,85,247,0.08)", border: "1px solid rgba(168,85,247,0.25)", borderRadius: 8, padding: "8px 12px" }}>
          {t("aitBeforeHistory").replace("{date}", fmtDay(data.historyStart))}
        </div>
      )}

      {loading && !data && <div style={{ fontSize: 13, color: "var(--color-text-secondary)" }}>{t("loading")}</div>}
      {error && <div style={{ fontSize: 13, color: "#EF4444" }}>{error}</div>}
      {noData && (
        <div style={{ ...card, display: "flex", gap: 10, alignItems: "flex-start" }}>
          <Sparkles size={16} style={{ color: "#A855F7", flexShrink: 0, marginTop: 2 }} />
          <div style={{ fontSize: 13, color: "var(--color-text-secondary)" }}>{t("aitNotSynced")}</div>
        </div>
      )}

      {data && !noData && (
        <>
          {/* KPIs */}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 10, opacity: loading ? 0.6 : 1 }}>
            {kpi(t("aitClicks"), fmt(data.totals.clicks), <Delta v={data.change.clicks} />)}
            {kpi(t("aitImpressions"), fmt(data.totals.impressions), <Delta v={data.change.impressions} />)}
            {kpi("CTR", data.totals.ctr == null ? "—" : `${data.totals.ctr}%`, <Delta v={data.change.ctr} suffix=" pp" />)}
            {kpi(t("aitClickShare"), data.totals.clickShare == null ? "—" : `${data.totals.clickShare}%`,
              <span style={{ color: "var(--color-text-tertiary)" }}>{t("aitOfAll").replace("{n}", fmt(data.totals.overallClicks))}</span>, t("aitShareHint"))}
            {kpi(t("aitImprShare"), data.totals.impressionShare == null ? "—" : `${data.totals.impressionShare}%`,
              <span style={{ color: "var(--color-text-tertiary)" }}>{t("aitOfAll").replace("{n}", fmt(data.totals.overallImpressions))}</span>, t("aitShareHint"))}
          </div>

          {/* Daily chart */}
          <div style={{ ...card, height: 240 }}>
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={chart} margin={{ top: 8, right: 8, bottom: 0, left: -10 }}>
                <CartesianGrid stroke="var(--color-border)" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 10, fill: "var(--color-text-tertiary)" }} minTickGap={24} />
                <YAxis yAxisId="c" tick={{ fontSize: 10, fill: "var(--color-text-tertiary)" }} allowDecimals={false} />
                <YAxis yAxisId="i" orientation="right" tick={{ fontSize: 10, fill: "var(--color-text-tertiary)" }} allowDecimals={false} />
                <Tooltip contentStyle={{ background: "var(--color-card)", border: "1px solid var(--color-border)", borderRadius: 8, fontSize: 12 }} />
                <Area yAxisId="c" type="monotone" dataKey="clicks" name={t("aitClicks")} stroke="#A855F7" fill="rgba(168,85,247,0.18)" strokeWidth={2} connectNulls={false} isAnimationActive={false} />
                <Line yAxisId="i" type="monotone" dataKey="impressions" name={t("aitImpressions")} stroke="var(--metric-impressions)" dot={false} strokeWidth={1.5} connectNulls={false} isAnimationActive={false} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>

          {/* Portfolio: per-site table */}
          {portfolio && data.sites && (
            <Section title={t("aitSites")} onCsv={data.sites.length ? () => exportCsv("sites", ["site", "ai_clicks", "ai_impressions", "all_clicks", "click_share_pct", "prev_ai_clicks", "clicks_change_pct", "impressions_change_pct"],
              (data.sites ?? []).map(s => [s.url, s.clicks, s.impressions, s.overallClicks, s.clickShare ?? "", s.prevClicks, s.clicksChange ?? "", s.impressionsChange ?? ""])) : undefined}>
              <table style={{ width: "100%", borderCollapse: "collapse" }}>
                <thead><tr><th style={th}>{t("aitSite")}</th><th style={thR}>{t("aitClicks")}</th><th style={thR}>{t("aitImpressions")}</th><th style={thR}>{t("aitClickShare")}</th><th style={thR}>Δ {t("clicks")}</th></tr></thead>
                <tbody>
                  {data.sites.map(s => (
                    <tr key={s.siteId}>
                      <td style={td}><a href={`/site/${encodeURIComponent(s.url)}?tab=ai`} style={{ color: "inherit" }}>{s.url}</a></td>
                      <td style={tdR}>{fmt(s.clicks)}</td><td style={tdR}>{fmt(s.impressions)}</td>
                      <td style={tdR}>{s.clickShare == null ? "—" : `${s.clickShare}%`}</td><td style={tdR}><Delta v={s.clicksChange} /></td>
                    </tr>
                  ))}
                  {data.sites.length === 0 && <tr><td style={{ ...td, color: "var(--color-text-tertiary)" }} colSpan={5}>{t("aitNoRows")}</td></tr>}
                </tbody>
              </table>
            </Section>
          )}

          {/* Top pages */}
          <Section title={t("aitTopPages")} onCsv={data.pages.length ? () => exportCsv("pages", portfolio ? ["site", "page", "clicks", "impressions", "ctr"] : ["page", "clicks", "impressions", "ctr"],
            data.pages.map(p => portfolio ? [p.site, p.key, p.clicks, p.impressions, p.ctr ?? ""] : [p.key, p.clicks, p.impressions, p.ctr ?? ""])) : undefined}>
            <table style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead><tr><th style={th}>{t("aitPage")}</th><th style={thR}>{t("clicks")}</th><th style={thR}>{t("impressions")}</th><th style={thR}>CTR</th></tr></thead>
              <tbody>
                {data.pages.slice(0, pageLimit).map(p => (
                  <tr key={`${p.siteId}|${p.key}`}>
                    <td style={{ ...td, maxWidth: 520, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      <a href={p.key} target="_blank" rel="noreferrer" style={{ color: "inherit" }} title={p.key}>{p.key.replace(/^https?:\/\//, "")}</a>
                    </td>
                    <td style={tdR}>{fmt(p.clicks)}</td><td style={tdR}>{fmt(p.impressions)}</td><td style={tdR}>{p.ctr == null ? "—" : `${p.ctr}%`}</td>
                  </tr>
                ))}
                {data.pages.length === 0 && <tr><td style={{ ...td, color: "var(--color-text-tertiary)" }} colSpan={4}>{t("aitNoRows")}</td></tr>}
              </tbody>
            </table>
            {data.pages.length > pageLimit && (
              <div style={{ padding: 10, textAlign: "center" }}>
                <button style={ghostBtn} onClick={() => setPageLimit(n => n + 50)}>{t("aitShowMore")}</button>
              </div>
            )}
          </Section>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", gap: 12 }}>
            {keyTable(data.countries, t("aitCountry"), "countries")}
            {keyTable(data.devices, t("aitDevice"), "devices")}
          </div>

          {/* Creator profiles — portfolio only, and only when the accounts have any */}
          {portfolio && data.creators && data.creators.length > 0 && (
            <Section title={t("aitCreators")} onCsv={() => exportCsv("creators", ["platform", "profile", "clicks", "impressions", "ctr", "prev_clicks", "clicks_change_pct"],
              data.creators!.map(c => [PLATFORM[c.platform] ?? c.platform, c.label, c.clicks, c.impressions, c.ctr ?? "", c.prevClicks, c.clicksChange ?? ""]))}>
              <table style={{ width: "100%", borderCollapse: "collapse" }}>
                <thead><tr><th style={th}>{t("aitProfile")}</th><th style={thR}>{t("aitClicks")}</th><th style={thR}>{t("aitImpressions")}</th><th style={thR}>CTR</th><th style={thR}>Δ {t("clicks")}</th></tr></thead>
                <tbody>
                  {data.creators.map(c => (
                    <tr key={c.id}>
                      <td style={td}>
                        <span style={{ fontSize: 10, fontWeight: 700, padding: "1px 6px", borderRadius: 6, background: "rgba(255,255,255,0.06)", color: "var(--color-text-secondary)", marginRight: 6 }}>{PLATFORM[c.platform] ?? c.platform}</span>
                        {c.label}
                      </td>
                      <td style={tdR}>{fmt(c.clicks)}</td><td style={tdR}>{fmt(c.impressions)}</td>
                      <td style={tdR}>{c.ctr == null ? "—" : `${c.ctr}%`}</td><td style={tdR}><Delta v={c.clicksChange} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Section>
          )}

          <div style={{ fontSize: 11, color: "var(--color-text-tertiary)" }}>{t("aitFootnote")}</div>
        </>
      )}
    </div>
  );
}
