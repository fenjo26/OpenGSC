"use client";

// The Search Console view of /chains: loads GET /api/chains and switches between the overview and
// one chain. One request serves both; changing period, chain, metric or chart limit repeats it.
// Data already on screen stays there while a reload runs, and after a failed one.

import { useEffect, useRef, useState } from "react";
import { useLanguage } from "@/lib/i18n/LanguageProvider";
import { usePersistedState, isChainsPeriod } from "@/lib/usePersistedState";
import ChainsOverview from "./ChainsOverview";
import ChainView from "./ChainView";
import type { ChainsData } from "./ui";

type Period = "7d" | "28d";

export default function GscView({ scope, onScope, reloadKey, onChanged }: {
  /** A chain id, "unchained", or null for the overview. */
  scope: string | null;
  onScope: (s: string | null) => void;
  reloadKey: number;
  onChanged: () => void;
}) {
  const { t } = useLanguage();
  const [period, setPeriod] = usePersistedState<Period>("chains_period", "7d", isChainsPeriod, "period");
  const [metric, setMetric] = useState<"clicks" | "impressions">("clicks");
  const [limit, setLimit] = useState<number | "all">(12);
  const [data, setData] = useState<ChainsData | null>(null);
  // `loading` is derived — the request key on screen vs the one asked for — so no state is set
  // synchronously when a request starts. `retry` bumps the key to repeat the same request.
  const [retry, setRetry] = useState(0);
  const [done, setDone] = useState<{ key: string; failed: boolean } | null>(null);
  const [notFound, setNotFound] = useState(false);
  const seq = useRef(0);

  const query = new URLSearchParams({ period, metric, limit: String(limit) });
  if (scope) query.set("scope", scope);
  const key = `${query}#${retry}#${reloadKey}`;
  const loading = done?.key !== key;
  const failed = !loading && !!done?.failed;

  const setScope = (s: string | null) => {
    setNotFound(false);
    onScope(s);
  };

  useEffect(() => {
    const my = ++seq.current;
    const [qs] = key.split("#");
    (async () => {
      let ok = false;
      try {
        const res = await fetch(`/api/chains?${qs}`, { cache: "no-store" });
        const body = res.ok ? ((await res.json()) as ChainsData) : null;
        if (my !== seq.current) return;
        if (body) {
          ok = true;
          setData(body);
          if (!("needsDbPush" in body) && body.scopeError === "not_found") {
            setNotFound(true);
            onScope(null);
          }
        }
      } catch { /* reported below as a failed read */ }
      if (my === seq.current) setDone({ key, failed: !ok });
    })();
    // onScope is the page's setter; the request is keyed on `key` alone.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const load = () => setRetry(r => r + 1);

  const overview = data && !("needsDbPush" in data) ? data : null;
  // The scope on screen must be the one asked for: after switching chains the previous chain's
  // data is not shown under the new name while the request runs.
  const sc = overview?.scope;
  const scopeData = sc && scope && (sc.kind === "unchained" ? scope === "unchained" : sc.id === scope) ? sc : null;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
      {/* The controls read the URL and localStorage, which the server render cannot see: they
          appear once the first answer is in, so hydration never meets a different period. */}
      {done && <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "8px" }}>
        {(["7d", "28d"] as const).map(p => (
          <button key={p} className={`pill${period === p ? " active" : ""}`} onClick={() => setPeriod(p)}>{p}</button>
        ))}
        {overview && (
          <select value={scope ?? ""} onChange={e => setScope(e.target.value || null)} aria-label={t("chainsNavTitle")}
            className="tool-input" style={{ width: "auto", maxWidth: "100%", minWidth: 0, flex: "0 1 auto", padding: "6px 10px" }}>
            <option value="">{t("chainsScopeOverview")}</option>
            {overview.chains.map(c => (
              <option key={c.id} value={c.id}>
                {c.name} · {t("chainsColSites")}: {c.hosts.length}
              </option>
            ))}
            <option value="unchained">{t("chainsScopeUnchained").replace("{n}", String(overview.unchained.length))}</option>
          </select>
        )}
        {overview && (
          <span style={{ fontSize: "12px", color: "var(--color-text-secondary)" }}>
            {overview.window.curr.from} — {overview.window.curr.to}{loading ? " · …" : ""}
          </span>
        )}
      </div>}

      {notFound && <div style={{ fontSize: "13px", color: "#F59E0B" }}>{t("chainsErrNotFound")}</div>}
      {failed && (
        <div style={{ display: "flex", alignItems: "center", gap: "10px", fontSize: "13px", color: "#EF4444" }}>
          {t("chainsErrRead")}
          <button className="pill" onClick={() => load()}>{t("chainsRetry")}</button>
        </div>
      )}

      {!data && loading && <div style={{ fontSize: "13px", color: "var(--color-text-secondary)" }}>…</div>}

      {data && "needsDbPush" in data && (
        <div style={{ padding: "10px 12px", borderRadius: "8px", border: "1px solid rgba(245,158,11,0.35)", background: "rgba(245,158,11,0.08)", fontSize: "13px" }}>
          {t("annErrNeedsDbPush")}
        </div>
      )}

      {overview && !scope && <ChainsOverview data={overview} onOpen={id => setScope(id)} onLinked={() => { load(); onChanged(); }} />}
      {overview && scope && !scopeData && loading && <div style={{ fontSize: "13px", color: "var(--color-text-secondary)" }}>…</div>}
      {overview && scope && scopeData && (
        <ChainView scope={scopeData} limit={limit} onMetric={setMetric} onLimit={setLimit} />
      )}
    </div>
  );
}
