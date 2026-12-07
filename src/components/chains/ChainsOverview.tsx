"use client";

// Overview of every chain: KPIs, the table of chains (all of them, no cut-off), the live sites
// without a chain, and the detector's suggestions.

import Link from "next/link";
import { useLanguage } from "@/lib/i18n/LanguageProvider";
import { deltaPct } from "@/lib/chains/overview";
import SuggestionsCard from "./SuggestionsCard";
import { Delta, Kpi, fmt, hostOf, th, td, scroller, type ChainsOverview as Overview } from "./ui";

export default function ChainsOverview({ data, onOpen, onLinked }: { data: Overview; onOpen: (id: string) => void; onLinked: () => void }) {
  const { t } = useLanguage();
  const sitesInChains = data.chains.reduce((a, c) => a + c.hosts.length, 0);
  const d = (c: { curr: { clicks: number } | null; prev: { clicks: number } | null }) =>
    c.curr && c.prev ? deltaPct(c.curr.clicks, c.prev.clicks) : null;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "10px" }}>
        <Kpi label={t("chainsKpiChains")} value={fmt(data.chains.length)} />
        <Kpi label={t("chainsKpiSitesInChains")} value={fmt(sitesInChains)} />
        <Kpi label={t("chainsKpiUnchained")} value={fmt(data.unchained.length)}
          sub={data.hiddenUnchainedCount > 0 ? t("chainsKpiHiddenUnchained").replace("{n}", String(data.hiddenUnchainedCount)) : undefined} />
        <Kpi label={t("chainsKpiSwitches")} value={fmt(data.switchesInPeriod)} sub={data.movesInPeriod ? `${t("chainsKpiMoves")}: ${data.movesInPeriod}` : undefined} />
        <Kpi label={t("chainsKpiSuggestions")} value={data.suggestions.length > 0
          ? <a href="#chains-suggestions" onClick={e => { e.preventDefault(); document.getElementById("chains-suggestions")?.scrollIntoView({ behavior: "smooth" }); }}
              style={{ color: "var(--color-accent-blue)", textDecoration: "underline" }}>{data.suggestions.length}</a>
          : "0"} />
        <Kpi label={t("chainsKpiClicks")} value={fmt(data.totals.curr?.clicks)}
          sub={<><Delta v={d(data.totals)} /> {t("chainsVsPrev")}</>} />
      </div>

      {data.chains.length === 0 ? (
        <div className="card" style={{ padding: "16px" }}>
          <div style={{ fontSize: "15px", fontWeight: 700, marginBottom: 4 }}>{t("chainsEmptyTitle")}</div>
          <div style={{ fontSize: "13px", color: "var(--color-text-secondary)", lineHeight: 1.45 }}>{t("chainsEmptyText")}</div>
        </div>
      ) : (
        <div className="card" style={{ padding: "4px 0" }}>
          <div style={scroller}>
            <table style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead>
                <tr>
                  <th style={th}>{t("chainsColChain")}</th>
                  <th style={th}>{t("chainsColSites")}</th>
                  <th style={th}>{t("chainsKpiSwitches")}</th>
                  <th style={th}>{t("clicks")}</th>
                  <th style={th}>Δ%</th>
                  <th style={th}>{t("impressions")}</th>
                </tr>
              </thead>
              <tbody>
                {data.chains.map(c => (
                  <tr key={c.id} onClick={() => onOpen(c.id)} style={{ cursor: "pointer" }}
                    tabIndex={0} onKeyDown={e => { if (e.key === "Enter") onOpen(c.id); }}>
                    <td style={{ ...td, fontWeight: 600 }}>{c.name}</td>
                    <td style={td} title={c.hostsWithoutSite.length ? `${t("chainsNoGscSite")}: ${c.hostsWithoutSite.join(", ")}` : undefined}>
                      {c.sites.length}{c.hostsWithoutSite.length ? ` / ${c.hosts.length}` : ""}
                    </td>
                    <td style={td}>{c.switchesInPeriod}</td>
                    <td style={td}>{fmt(c.curr?.clicks)}</td>
                    <td style={td}><Delta v={d(c)} /></td>
                    <td style={td}>{fmt(c.curr?.impressions)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {data.unchained.length > 0 && (
        <details className="card" style={{ padding: "12px 16px" }}>
          <summary style={{ cursor: "pointer", fontSize: "14px", fontWeight: 600 }}>{t("chainsUnchainedList")} ({data.unchained.length})</summary>
          <div style={{ ...scroller, marginTop: 8 }}>
            <table style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead>
                <tr>
                  <th style={th}>{t("chainsColumnSite")}</th>
                  <th style={th}>{t("clicks")}</th>
                  <th style={th}>Δ%</th>
                </tr>
              </thead>
              <tbody>
                {data.unchained.map(s => (
                  <tr key={s.id}>
                    <td style={td}><Link href={`/site/${s.id}`} style={{ color: "var(--color-accent-blue)" }}>{hostOf(s.url)}</Link></td>
                    <td style={td}>{fmt(s.curr?.clicks)}</td>
                    <td style={td}><Delta v={d(s)} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}

      <SuggestionsCard suggestions={data.suggestions} onLinked={onLinked} />
    </div>
  );
}
