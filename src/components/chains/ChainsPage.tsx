"use client";

// /chains. Two sources of the same chains:
//   Rybbit           — hourly, the last 24 h / 48 h / 7 days, every host the tracker sees (default
//                      when Rybbit is connected: a network that re-glues daily lives by the hour);
//   Search Console   — daily, final two days late, the sites that have a property.
// The chain picked stays the same across both (?chain=), and chains are managed below either view.

import { useEffect, useState } from "react";
import Link from "next/link";
import { useLanguage } from "@/lib/i18n/LanguageProvider";
import { setUrlParam } from "@/lib/usePersistedState";
import GscView from "./GscView";
import LiveView from "./LiveView";
import ChainsManager from "./ChainsManager";

type Source = "rybbit" | "gsc";

function removeUrlParam(param: string) {
  if (typeof window === "undefined") return;
  const url = new URL(window.location.href);
  url.searchParams.delete(param);
  window.history.replaceState(null, "", url);
}

export default function ChainsPage() {
  const { t } = useLanguage();
  const [rybbit, setRybbit] = useState<boolean | null>(null);
  const [source, setSourceState] = useState<Source | null>(null);
  const [scope, setScopeState] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  // Reads the URL and the Rybbit status after mount, so the server render and hydration agree.
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    const wanted = p.get("source");
    const chain = p.get("chain");
    fetch("/api/settings/rybbit", { cache: "no-store" })
      .then(r => (r.ok ? r.json() : { configured: false }))
      .catch(() => ({ configured: false }))
      .then((d: { configured?: boolean }) => {
        const on = !!d.configured;
        setRybbit(on);
        setSourceState(wanted === "gsc" || !on ? "gsc" : "rybbit");
        setScopeState(chain);
      });
  }, []);

  const setSource = (s: Source) => { setSourceState(s); setUrlParam("source", s); };
  const setScope = (s: string | null) => {
    const v = s === "all" ? null : s;
    setScopeState(v);
    if (v) setUrlParam("chain", v); else removeUrlParam("chain");
  };
  const changed = () => setReloadKey(k => k + 1);

  if (source === null) return <div style={{ fontSize: "13px", color: "var(--color-text-secondary)" }}>…</div>;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
        {rybbit && (
          <>
            <button className={`pill${source === "rybbit" ? " active" : ""}`} onClick={() => setSource("rybbit")}>{t("chainsSourceRybbit")}</button>
            <button className={`pill${source === "gsc" ? " active" : ""}`} onClick={() => setSource("gsc")}>{t("chainsSourceGsc")}</button>
          </>
        )}
        {rybbit === false && (
          <span style={{ fontSize: "12px", color: "var(--color-text-secondary)" }}>
            {t("chainsRybbitPitch")} <Link href="/settings?tab=integrations" style={{ color: "var(--color-accent-blue)" }}>{t("chainsRybbitConnect")}</Link>
          </span>
        )}
      </div>

      {source === "rybbit"
        ? <LiveView scope={scope ?? "all"} onScope={setScope} reloadKey={reloadKey} onChanged={changed} />
        : <GscView scope={scope} onScope={setScope} reloadKey={reloadKey} onChanged={changed} />}

      <ChainsManager reloadKey={reloadKey} onChanged={changed} />
    </div>
  );
}
