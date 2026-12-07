"use client";

// Hourly view of the chains from Rybbit: every chain and host over the last 24 h / 48 h / 7 days,
// stacked by chain or by host — "which domain carries the slot right now" at a glance — with the
// switch detector's counters and latest events.

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useLanguage } from "@/lib/i18n/LanguageProvider";
import { usePersistedState, setUrlParam } from "@/lib/usePersistedState";
import { REST_KEY } from "@/lib/chains/series";
import type { LiveAnswer, LiveView as Live } from "@/lib/chains/live";
import ChainChart from "./ChainChart";
import EventsCard from "./EventsCard";
import { Kpi, fmt, th, td, scroller } from "./ui";

type Period = "24h" | "48h" | "7d";
type Source = "all" | "search_ai" | "search" | "ai";
type Metric = "users" | "sessions" | "pageviews";
const isPeriod = (v: unknown) => v === "24h" || v === "48h" || v === "7d";
const isSource = (v: unknown) => v === "all" || v === "search_ai" || v === "search" || v === "ai";
const isMetric = (v: unknown) => v === "users" || v === "sessions" || v === "pageviews";
const isChart = (v: unknown) => v === "chains" || v === "sites";
const UNCHAINED = "__unchained";

const hh = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
const dayHour = (iso: string) => new Date(iso).toLocaleString(undefined, { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

export default function LiveView({ scope, onScope, reloadKey, onChanged }: {
  scope: string;
  onScope: (s: string) => void;
  reloadKey: number;
  onChanged: () => void;
}) {
  const { t } = useLanguage();
  const [period, setPeriod] = usePersistedState<Period>("chains_live_period", "24h", isPeriod, "hperiod");
  const [source, setSource] = usePersistedState<Source>("chains_live_source", "all", isSource, "src");
  const [metric, setMetric] = usePersistedState<Metric>("chains_live_metric", "users", isMetric, "metric");
  const [chart, setChart] = usePersistedState<"chains" | "sites">("chains_live_chart", "chains", isChart, "chart");
  const [limit, setLimit] = useState<number | "all">(12);
  const [data, setData] = useState<LiveAnswer | null>(null);
  const [done, setDone] = useState<{ key: string; failed: boolean } | null>(null);
  const [retry, setRetry] = useState(0);
  const seq = useRef(0);

  const q = new URLSearchParams({ period, source, metric, chart, scope, limit: String(limit) });
  const key = `${q}#${retry}#${reloadKey}`;
  const loading = done?.key !== key;

  useEffect(() => {
    const my = ++seq.current;
    const [qs] = key.split("#");
    (async () => {
      let ok = false;
      try {
        const res = await fetch(`/api/chains/live?${qs}`, { cache: "no-store" });
        if (res.ok) {
          const body = (await res.json()) as LiveAnswer;
          if (my !== seq.current) return;
          setData(body);
          ok = true;
        }
      } catch { /* shown as a failed read */ }
      if (my === seq.current) setDone({ key, failed: !ok });
    })();
  }, [key]);

  const live = data && "configured" in data && data.configured ? (data as Live) : null;
  const groupName = useMemo(() => new Map((live?.groups ?? []).map(g => [g.id, g.name])), [live]);
  const labelOf = (k: string) => k === UNCHAINED ? t("chainsUnchainedList") : k === REST_KEY ? t("chainsRest").replace("{n}", String(live?.restCount ?? 0)) : groupName.get(k) ?? k;
  const colorOf = (k: string) => live?.keys.find(x => x.key === k)?.color ?? "#64748B";
  const fmtTick = period === "7d" ? dayHour : hh;

  const sel: React.CSSProperties = { width: "auto", maxWidth: "100%", padding: "6px 10px" };
  const pill = (on: boolean) => `pill${on ? " active" : ""}`;
  const unchainedHosts = live ? live.hosts.filter(h => !h.groupId) : [];

  const addToChain = async (groupId: string, host: string) => {
    await fetch("/api/chains/groups", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "add", id: groupId, host }) }).catch(() => {});
    onChanged();
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "8px" }}>
        {(["24h", "48h", "7d"] as const).map(p => (
          <button key={p} className={pill(period === p)} onClick={() => setPeriod(p)}>{t(`chainsLive_${p}` as never)}</button>
        ))}
        <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: "13px", color: "var(--color-text-secondary)" }}>
          {t("chainsSource")}
          <select className="tool-input" style={sel} value={source} onChange={e => setSource(e.target.value as Source)}>
            {(["all", "search_ai", "search", "ai"] as const).map(s => <option key={s} value={s}>{t(`chainsSource_${s}` as never)}</option>)}
          </select>
        </label>
        <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: "13px", color: "var(--color-text-secondary)" }}>
          {t("chainsColChain")}
          <select className="tool-input" style={{ ...sel, minWidth: 0 }} value={scope} onChange={e => onScope(e.target.value)}>
            <option value="all">{t("chainsScopeAll")}</option>
            {(live?.groups ?? []).map(g => <option key={g.id} value={g.id}>{g.name} · {t("chainsColSites")}: {g.members.length}</option>)}
            <option value="unchained">{t("chainsUnchainedList")}</option>
          </select>
        </label>
        {scope === "all" && (
          <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: "13px", color: "var(--color-text-secondary)" }}>
            {t("chainsChart")}
            <select className="tool-input" style={sel} value={chart} onChange={e => setChart(e.target.value as "chains" | "sites")}>
              <option value="chains">{t("chainsChartByChain")}</option>
              <option value="sites">{t("chainsChartBySite")}</option>
            </select>
          </label>
        )}
        {live && <span style={{ fontSize: "12px", color: "var(--color-text-secondary)" }}>{dayHour(live.hours.from)} — {hh(new Date(new Date(live.hours.to).getTime() + 3_600_000).toISOString())}{loading ? " · …" : ""}</span>}
      </div>

      {!data && loading && <div style={{ fontSize: "13px", color: "var(--color-text-secondary)" }}>…</div>}
      {done?.failed && !loading && (
        <div style={{ display: "flex", alignItems: "center", gap: 10, fontSize: "13px", color: "#EF4444" }}>
          {t("chainsErrRead")} <button className="pill" onClick={() => setRetry(r => r + 1)}>{t("chainsRetry")}</button>
        </div>
      )}
      {data && "needsDbPush" in data && (
        <div style={{ padding: "10px 12px", borderRadius: 8, border: "1px solid rgba(245,158,11,0.35)", background: "rgba(245,158,11,0.08)", fontSize: "13px" }}>{t("annErrNeedsDbPush")}</div>
      )}

      {live && (
        <>
          {live.scopeError === "not_found" && <div style={{ fontSize: "13px", color: "#F59E0B" }}>{t("chainsErrNotFound")}</div>}
          {live.status !== "ok" && (
            <div style={{ fontSize: "13px", color: live.status === "failed" ? "#EF4444" : "#F59E0B" }}>
              {live.status === "failed"
                ? <>{t(`rybbitErr_${live.error ?? "unreachable"}` as never)} · <span>{t("chainsRybbitFallback")}</span></>
                : t("chainsPartial").replace("{n}", String(live.hosts.filter(h => h.error).length))}
            </div>
          )}

          <div style={{ display: "flex", flexWrap: "wrap", gap: "10px" }}>
            <Kpi label={t("chainsKpiUsers")} value={fmt(live.totals.users)} sub={t("chainsUsersHint")} />
            <Kpi label={t("chainsKpiSessions")} value={fmt(live.totals.sessions)} />
            <Kpi label={t("chainsKpiPageviews")} value={fmt(live.totals.pageviews)} />
            <Kpi label={t("chainsKpiSwitches30d")} value={fmt(live.events.switches30d)} sub={`${t("chainsKpiSwitches24h")}: ${live.events.switches24h}`} />
            <Kpi label={t("chainsKpiDrops24h")} value={fmt(live.events.drops24h)} />
          </div>
          {!live.notifyOn && (
            <div style={{ fontSize: "12px", color: "var(--color-text-secondary)" }}>
              {t("chainsNotifyOff")} <Link href="/settings?tab=notifications" style={{ color: "var(--color-accent-blue)" }}>{t("chainsNotifyEnable")}</Link>
            </div>
          )}

          <div className="card" style={{ padding: "16px" }}>
            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, marginBottom: 10 }}>
              {(["users", "sessions", "pageviews"] as const).map(m => (
                <button key={m} className={pill(metric === m)} onClick={() => setMetric(m)}>{t(`chainsKpi${m === "users" ? "Users" : m === "sessions" ? "Sessions" : "Pageviews"}` as never)}</button>
              ))}
              {live.chart === "sites" && live.hosts.length > 12 && (
                <span style={{ display: "inline-flex", flexWrap: "wrap", alignItems: "center", gap: 6, marginLeft: "auto" }}>
                  <span style={{ fontSize: "12px", color: "var(--color-text-secondary)" }}>{t("chainsShowInChart")}:</span>
                  {([12, 30, "all"] as const).map(l => <button key={String(l)} className={pill(limit === l)} onClick={() => setLimit(l)}>{l === "all" ? t("chainsShowAll") : l}</button>)}
                </span>
              )}
            </div>
            {live.series.length > 0 && live.keys.length > 0
              ? <ChainChart rows={live.series} keys={live.keys.map(k => k.key)} colorOf={colorOf} labelOf={live.chart === "sites" ? (k => k === REST_KEY ? labelOf(k) : k) : labelOf} bars height={280} tickOf={fmtTick} titleOf={dayHour} />
              : <div style={{ fontSize: "13px", color: "var(--color-text-secondary)" }}>{live.hosts.length ? t("chainsNoTraffic") : t("chainsNoHosts")}</div>}
            {/* Legend: every series with its total — nothing on the chart is unnamed. */}
            {live.chart === "chains" && live.keys.length > 0 && (
              <div style={{ display: "flex", flexWrap: "wrap", gap: "6px 16px", marginTop: 10, fontSize: "12px" }}>
                {live.keys.map(k => {
                  const g = live.groups.find(x => x.id === k.key);
                  const total = g ? g.totals[live.metric] : unchainedHosts.reduce((a, h) => a + h.totals[live.metric], 0);
                  return (
                    <button key={k.key} onClick={() => onScope(k.key === UNCHAINED ? "unchained" : k.key)}
                      style={{ display: "inline-flex", alignItems: "center", gap: 6, background: "none", border: "none", padding: 0, cursor: "pointer", color: "var(--color-text-primary)", fontSize: "12px" }}>
                      <span aria-hidden style={{ width: 10, height: 10, borderRadius: 3, background: k.color }} />
                      {labelOf(k.key)} — <b>{fmt(total)}</b>
                    </button>
                  );
                })}
              </div>
            )}
            {live.restCount > 0 && <div style={{ marginTop: 6, fontSize: "12px", color: "var(--color-text-secondary)" }}>{t("chainsRest").replace("{n}", String(live.restCount))}</div>}
          </div>

          <div className="card" style={{ padding: "4px 0" }}>
            <div style={scroller}>
              <table style={{ width: "100%", borderCollapse: "collapse" }}>
                <thead>
                  <tr>
                    <th style={th}>{t("chainsColumnSite")}</th>
                    <th style={th}>{t("chainsColChain")}</th>
                    <th style={th}>{t("chainsKpiUsers")}</th>
                    <th style={th}>{t("chainsKpiSessions")}</th>
                    <th style={th}>{t("chainsKpiPageviews")}</th>
                  </tr>
                </thead>
                <tbody>
                  {live.hosts.map(h => (
                    <tr key={h.host}>
                      <td style={td}>
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                          <span aria-hidden style={{ width: 10, height: 10, borderRadius: 3, background: h.color, flex: "0 0 auto" }} />
                          {h.siteIds.length ? <Link href={`/site/${h.siteIds[0]}`} style={{ color: "var(--color-accent-blue)" }}>{h.host}</Link> : h.host}
                          {h.error && <span style={{ fontSize: "11px", color: "#EF4444" }}>{t(`rybbitErr_${h.error}` as never)}</span>}
                        </span>
                      </td>
                      <td style={td}>
                        {h.groupId ? groupName.get(h.groupId) : (live.groups.length > 0 ? (
                          <select className="tool-input" style={{ width: "auto", padding: "3px 8px", fontSize: "12px" }} value="" aria-label={t("chainsAddToChain")}
                            onChange={e => e.target.value && addToChain(e.target.value, h.host)}>
                            <option value="">{t("chainsAddToChain")}</option>
                            {live.groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
                          </select>
                        ) : "—")}
                      </td>
                      <td style={td}>{fmt(h.totals.users)}</td>
                      <td style={td}>{fmt(h.totals.sessions)}</td>
                      <td style={td}>{fmt(h.totals.pageviews)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {live.missing.length > 0 && (
              <div style={{ padding: "8px 12px", fontSize: "12px", color: "var(--color-text-secondary)" }}>
                {t("chainsMissingInRybbit")}: {live.missing.map(m => m.host).join(", ")}
              </div>
            )}
          </div>

          <EventsCard events={live.events.recent} groups={live.groups} onChanged={onChanged} />
        </>
      )}
    </div>
  );
}
