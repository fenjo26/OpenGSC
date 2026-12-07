"use client";

// One scope: a chain (head → last) or the live sites without a chain. KPIs, the stacked chart,
// a table of EVERY site of the scope (the chart may group some into "Other"; the table never
// does), and for a chain its moves with recovery figures.

import { useMemo, useState } from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { useLanguage } from "@/lib/i18n/LanguageProvider";
import { deltaPct } from "@/lib/chains/overview";
import { REST_COLOR } from "@/lib/chains/palette";
import { REST_KEY } from "@/lib/chains/series";
import ChainChart from "./ChainChart";
import { Delta, Kpi, fmt, hostOf, th, td, scroller, type ChainScope, type Metrics } from "./ui";

type SortKey = "clicks" | "delta" | "impressions" | "site";

const sumMetrics = (ms: (Metrics | null)[]) => {
  const xs = ms.filter((m): m is Metrics => m != null);
  if (!xs.length) return null;
  const clicks = xs.reduce((a, m) => a + m.clicks, 0);
  const impressions = xs.reduce((a, m) => a + m.impressions, 0);
  const posw = xs.reduce((a, m) => a + m.avgPosition * m.impressions, 0);
  return {
    clicks, impressions,
    ctrPercent: impressions ? Math.round((clicks / impressions) * 1000) / 10 : 0,
    avgPosition: impressions ? Math.round((posw / impressions) * 10) / 10 : 0,
  };
};

export default function ChainView({ scope, limit, onMetric, onLimit }: {
  scope: ChainScope;
  limit: number | "all";
  onMetric: (m: "clicks" | "impressions") => void;
  onLimit: (l: number | "all") => void;
}) {
  const { t } = useLanguage();
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: "clicks", desc: true });

  const curr = useMemo(() => sumMetrics(scope.sites.map(s => s.curr)), [scope]);
  const prev = useMemo(() => sumMetrics(scope.sites.map(s => s.prev)), [scope]);
  const byId = useMemo(() => new Map(scope.sites.map(s => [s.id, s])), [scope]);
  // The series columns are the charted sites (their own colour) plus "__rest" when some are grouped.
  const keys = useMemo(
    () => (scope.series.length ? Object.keys(scope.series[0]).filter(k => k !== "date") : []),
    [scope],
  );
  const colorOf = (k: string) => (k === REST_KEY ? REST_COLOR : byId.get(k)?.color ?? REST_COLOR);
  const labelOf = (k: string) => (k === REST_KEY ? t("chainsRest").replace("{n}", String(scope.restCount)) : hostOf(byId.get(k)?.url ?? k));

  const rows = useMemo(() => {
    const val = (s: ChainScope["sites"][number]): number | string => {
      if (sort.key === "site") return hostOf(s.url);
      if (sort.key === "delta") return s.deltaPct ?? -Infinity;
      return s.curr?.[sort.key] ?? -1;
    };
    return [...scope.sites].sort((a, b) => {
      const va = val(a), vb = val(b);
      const c = typeof va === "string" ? va.localeCompare(String(vb)) : (va as number) - (vb as number);
      return sort.desc ? -c : c;
    });
  }, [scope, sort]);

  const head = (key: SortKey, label: string) => (
    <th style={{ ...th, cursor: "pointer" }} aria-sort={sort.key === key ? (sort.desc ? "descending" : "ascending") : "none"}
      onClick={() => setSort(s => ({ key, desc: s.key === key ? !s.desc : key !== "site" }))}>
      {label}{sort.key === key ? (sort.desc ? " ↓" : " ↑") : ""}
    </th>
  );

  const last = scope.kind === "chain" ? scope.sites[scope.sites.length - 1] : null;
  const days = (v: number | null) => (v == null ? "—" : t("chainDays").replace("{n}", String(v)));
  const toggle = (active: boolean) => `pill${active ? " active" : ""}`;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "10px" }}>
        <Kpi label={t("clicks")} value={fmt(curr?.clicks)} sub={<><Delta v={curr && prev ? deltaPct(curr.clicks, prev.clicks) : null} /> {t("chainsVsPrev")}</>} />
        <Kpi label={t("impressions")} value={fmt(curr?.impressions)} sub={<><Delta v={curr && prev ? deltaPct(curr.impressions, prev.impressions) : null} /> {t("chainsVsPrev")}</>} />
        <Kpi label={t("colCtr")} value={curr ? `${curr.ctrPercent}%` : "—"} />
        <Kpi label={t("avgPosition")} value={curr ? String(curr.avgPosition) : "—"} />
        {last && (
          <Kpi label={t("chainsCurrentDomain")} value={<Link href={`/site/${last.id}`} style={{ color: "var(--color-accent-blue)", fontSize: "15px", overflowWrap: "anywhere" }}>{hostOf(last.url)}</Link>} />
        )}
        {scope.kind === "chain" && scope.moves.length > 0 && (
          <Kpi label={`${t("chainsMovesTotal")} · ${t("chainsKpiMoves")}`} value={`${scope.moves.length} · ${scope.moves.filter(m => m.date >= scope.window.curr.from).length}`} />
        )}
      </div>
      {scope.hostsWithoutSite.length > 0 && (
        <div style={{ fontSize: "12px", color: "var(--color-text-secondary)" }}>{t("chainsNoGscSite")}: {scope.hostsWithoutSite.join(", ")}</div>
      )}

      <div className="card" style={{ padding: "16px" }}>
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "8px", marginBottom: 10 }}>
          <button className={toggle(scope.metric === "clicks")} onClick={() => onMetric("clicks")}>{t("clicks")}</button>
          <button className={toggle(scope.metric === "impressions")} onClick={() => onMetric("impressions")}>{t("impressions")}</button>
          {scope.sites.length > 12 && (
            <span style={{ display: "inline-flex", flexWrap: "wrap", alignItems: "center", gap: "6px", marginLeft: "auto" }}>
              <span style={{ fontSize: "12px", color: "var(--color-text-secondary)" }}>{t("chainsShowInChart")}:</span>
              {([12, 30, "all"] as const).map(l => (
                <button key={String(l)} className={toggle(limit === l)} onClick={() => onLimit(l)}>{l === "all" ? t("chainsShowAll") : l}</button>
              ))}
            </span>
          )}
        </div>
        <ChainChart rows={scope.series} keys={keys} colorOf={colorOf} labelOf={labelOf} markers={scope.markers} height={260} />
        {scope.restCount > 0 && (
          <div style={{ marginTop: 6, fontSize: "12px", color: "var(--color-text-secondary)", display: "flex", alignItems: "center", gap: 6 }}>
            <span style={{ width: 8, height: 8, borderRadius: "50%", background: REST_COLOR }} />
            {t("chainsRest").replace("{n}", String(scope.restCount))}
          </div>
        )}
      </div>

      <div className="card" style={{ padding: "4px 0" }}>
        <div style={scroller}>
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead>
              <tr>
                {head("site", t("chainsColumnSite"))}
                {head("clicks", t("clicks"))}
                {head("delta", "Δ%")}
                {head("impressions", t("impressions"))}
              </tr>
            </thead>
            <tbody>
              {rows.map(s => (
                <tr key={s.id}>
                  <td style={td}>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                      <span aria-hidden style={{ width: 10, height: 10, borderRadius: 3, background: s.color, flex: "0 0 auto" }} />
                      <Link href={`/site/${s.id}`} style={{ color: "var(--color-accent-blue)" }}>{hostOf(s.url)}</Link>
                      {s.archived && <span className="pill" style={{ padding: "1px 8px", fontSize: "11px", cursor: "default" }}>{t("chainsArchived")}</span>}
                      {s.hidden && <span className="pill" style={{ padding: "1px 8px", fontSize: "11px", cursor: "default" }}>{t("chainsHidden")}</span>}
                    </span>
                  </td>
                  <td style={td}>{fmt(s.curr?.clicks)}</td>
                  <td style={td}><Delta v={s.deltaPct} /></td>
                  <td style={td}>{fmt(s.curr?.impressions)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {scope.kind === "chain" && scope.moves.length > 0 && (
        <div className="card" style={{ padding: "12px 16px" }}>
          <div style={{ fontSize: "14px", fontWeight: 700, marginBottom: 4 }}>{t("chainsMoves")}</div>
          {scope.moves.map(m => (
            <div key={m.id} style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "8px 18px", padding: "10px 0", borderTop: "1px solid var(--color-border)", fontSize: "12px" }}>
              <div style={{ minWidth: 0, flex: "1 1 220px" }}>
                <div style={{ fontWeight: 700, fontSize: "13px", display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                  {hostOf(m.fromUrl)} <ArrowRight size={13} aria-hidden /> {hostOf(m.toUrl)}
                </div>
                <div style={{ color: "var(--color-text-secondary)", marginTop: 2 }}>
                  {m.date} · {t(`chainReason_${m.reason}` as never)}{m.redirect301 ? " · 301" : ""}{m.note ? ` · ${m.note}` : ""}
                </div>
              </div>
              <div title={t("chainBaselineHint")}><span style={{ color: "var(--color-text-secondary)" }}>{t("chainBaseline")}</span> <b>{m.recovery.baseline}</b>/{t("chainPerDay")}</div>
              <div><span style={{ color: "var(--color-text-secondary)" }}>50%:</span> <b>{days(m.recovery.daysTo50)}</b></div>
              <div><span style={{ color: "var(--color-text-secondary)" }}>80%:</span> <b>{days(m.recovery.daysTo80)}</b></div>
              <div><span style={{ color: "var(--color-text-secondary)" }}>{t("chainNow")}</span> <b>{m.recovery.nowPct == null ? "—" : `${m.recovery.nowPct}%`}</b></div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
