"use client";

// The switch detector's latest events: a domain lost its share of the traffic and another picked
// it up (switch), or nobody did (drop). Each row offers the one action that makes sense for it.

import { useState } from "react";
import { useLanguage } from "@/lib/i18n/LanguageProvider";
import type { LiveEvent } from "@/lib/chains/live";

type Group = { id: string; name: string; members: { host: string }[] };

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

async function post(body: Record<string, unknown>): Promise<boolean> {
  try {
    const r = await fetch("/api/chains/groups", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return r.ok;
  } catch { return false; }
}

export default function EventsCard({ events, groups, onChanged }: { events: LiveEvent[]; groups: Group[]; onChanged: () => void }) {
  const { t } = useLanguage();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState(false);
  if (!events.length) return null;
  const groupOf = new Map(groups.flatMap(g => g.members.map(m => [m.host, g.id] as const)));
  const nameOf = new Map(groups.map(g => [g.id, g.name]));

  const act = async (id: string, body: Record<string, unknown>) => {
    setBusy(id); setError(false);
    const ok = await post(body);
    setBusy(null);
    if (ok) onChanged(); else setError(true);
  };

  const btn: React.CSSProperties = { padding: "3px 10px", borderRadius: 6, border: "1px solid var(--color-accent-blue)", background: "transparent", color: "var(--color-accent-blue)", fontSize: "12px", cursor: "pointer" };

  return (
    <div className="card" style={{ padding: "12px 16px" }}>
      <div style={{ fontSize: "14px", fontWeight: 700, marginBottom: 2 }}>{t("chainsEventsTitle")}</div>
      <div style={{ fontSize: "12px", color: "var(--color-text-secondary)", marginBottom: 8, lineHeight: 1.45 }}>{t("chainsEventsHint")}</div>
      {events.map(e => {
        const fromG = groupOf.get(e.fromHost) ?? null;
        const toG = e.toHost ? groupOf.get(e.toHost) ?? null : null;
        let action: React.ReactNode = null;
        if (e.kind === "switch" && e.toHost) {
          if (e.autoAdded && toG) {
            action = <button style={btn} disabled={!!busy} onClick={() => act(e.id, { action: "remove", id: toG, host: e.toHost })}>{t("chainsUndoAutoAdd")}</button>;
          } else if (fromG && !toG) {
            action = <button style={btn} disabled={!!busy} onClick={() => act(e.id, { action: "add", id: fromG, host: e.toHost })}>{t("chainsAddToNamed").replace("{chain}", nameOf.get(fromG) ?? "")}</button>;
          } else if (!fromG && !toG) {
            action = <button style={btn} disabled={!!busy} onClick={() => act(e.id, { action: "create", name: `${e.fromHost} → ${e.toHost}`, hosts: [e.fromHost, e.toHost] })}>{t("chainsCreateFromPair")}</button>;
          }
        }
        return (
          <div key={e.id} style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "6px 14px", padding: "8px 0", borderTop: "1px solid var(--color-border)", fontSize: "13px" }}>
            <span style={{ color: "var(--color-text-secondary)", fontSize: "12px", minWidth: 92 }}>{when(e.riseHour && e.riseHour > e.hour ? e.riseHour : e.hour)}</span>
            <span style={{ fontWeight: 600, overflowWrap: "anywhere" }}>
              {e.kind === "switch" ? `${t("chainsEventSwitch")}: ${e.fromHost} → ${e.toHost}` : `${t("chainsEventDrop")}: ${e.fromHost}`}
            </span>
            <span style={{ fontSize: "12px", color: "var(--color-text-secondary)" }}>
              {t("chainsEventNumbers").replace("{was}", String(e.fromBaseline)).replace("{now}", String(e.fromLast))}
              {e.toLast != null ? ` · ${e.toHost}: ${e.toLast}/${t("chainsPerHour")}` : ""}
              {e.groupId && nameOf.get(e.groupId) ? ` · ${nameOf.get(e.groupId)}` : ""}
              {e.autoAdded ? ` · ${t("chainsAutoAdded")}` : ""}
            </span>
            {action && <span style={{ marginLeft: "auto" }}>{busy === e.id ? "…" : action}</span>}
          </div>
        );
      })}
      {error && <div style={{ marginTop: 6, fontSize: "12px", color: "#EF4444" }}>{t("annSaveFailed")}</div>}
    </div>
  );
}
