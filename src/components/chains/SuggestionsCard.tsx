"use client";

// "Looks like a move — link it?": moves the detector recognised from daily clicks. A guess, so it
// is labelled as one, and every row is linked by hand.

import { useState } from "react";
import { useLanguage } from "@/lib/i18n/LanguageProvider";
import { hostOf, type ChainsOverview } from "./ui";

type Suggestion = ChainsOverview["suggestions"][number];

export default function SuggestionsCard({ suggestions, onLinked }: { suggestions: Suggestion[]; onLinked: () => void }) {
  const { t } = useLanguage();
  const [busy, setBusy] = useState<string | null>(null);
  const [gone, setGone] = useState<Set<string>>(new Set());
  const [error, setError] = useState(false);
  const rows = suggestions.filter(s => !gone.has(`${s.fromSiteId}>${s.toSiteId}`));
  if (!rows.length) return null;

  const link = async (s: Suggestion) => {
    const key = `${s.fromSiteId}>${s.toSiteId}`;
    setBusy(key); setError(false);
    try {
      // The new site joins the old one's chain; two sites without a chain become one.
      const body = s.fromChainId
        ? { action: "add", id: s.fromChainId, host: hostOf(s.toUrl) }
        : { action: "create", name: `${hostOf(s.fromUrl)} → ${hostOf(s.toUrl)}`, hosts: [hostOf(s.fromUrl), hostOf(s.toUrl)] };
      const res = await fetch("/api/chains/groups", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      if (res.ok) onLinked();
      else if (res.status === 409) { setGone(g => new Set(g).add(key)); onLinked(); }
      else setError(true);
    } catch { setError(true); }
    setBusy(null);
  };

  return (
    <div id="chains-suggestions" className="card" style={{ padding: "16px", borderColor: "color-mix(in srgb, var(--color-accent-blue) 35%, transparent)" }}>
      <div style={{ fontSize: "14px", fontWeight: 700, marginBottom: 4 }}>{t("chainSuggestions")}</div>
      <div style={{ fontSize: "12px", color: "var(--color-text-secondary)", marginBottom: 10, lineHeight: 1.45 }}>{t("chainsSuggestionsHint")}</div>
      {rows.map(s => {
        const key = `${s.fromSiteId}>${s.toSiteId}`;
        return (
          <div key={key} style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "8px", fontSize: "13px", padding: "6px 0", borderTop: "1px solid var(--color-border)" }}>
            <span style={{ minWidth: 0, overflowWrap: "anywhere" }}>{hostOf(s.fromUrl)} → {hostOf(s.toUrl)} · {s.date}</span>
            <button disabled={busy != null} onClick={() => link(s)}
              style={{ marginLeft: "auto", padding: "4px 12px", borderRadius: "6px", border: "1px solid var(--color-accent-blue)", background: "transparent", color: "var(--color-accent-blue)", fontSize: "12px", cursor: busy ? "wait" : "pointer" }}>
              {busy === key ? "…" : t(s.fromChainId ? "chainsAddToChain" : "chainsCreateFromPair")}
            </button>
          </div>
        );
      })}
      {error && <div style={{ marginTop: 8, fontSize: "12px", color: "#EF4444" }}>{t("annSaveFailed")}</div>}
    </div>
  );
}
