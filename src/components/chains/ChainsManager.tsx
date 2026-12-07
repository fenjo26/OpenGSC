"use client";

// Managing chains: create, rename, delete, add and remove domains, auto-add on or off. A chain is
// a group of domains of one slot; the hourly detector adds the domain that picked up a member's
// traffic by itself when auto-add is on.

import { useEffect, useState } from "react";
import { X, Trash2, Plus } from "lucide-react";
import { useLanguage } from "@/lib/i18n/LanguageProvider";
import type { ChainGroupRow } from "@/lib/chains/groups";

type Data = { groups: ChainGroupRow[]; rybbitHosts: string[] | null; movesCount: number } | { needsDbPush: true };

const ERR: Record<string, string> = { host_taken: "chainsErrHostTaken", bad_host: "chainsErrBadHost", bad_name: "chainsErrBadName", needs_db_push: "annErrNeedsDbPush" };

export default function ChainsManager({ reloadKey, onChanged }: { reloadKey: number; onChanged: () => void }) {
  const { t } = useLanguage();
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [newName, setNewName] = useState("");
  const [newHosts, setNewHosts] = useState("");
  const [adding, setAdding] = useState<Record<string, string>>({});

  useEffect(() => {
    let alive = true;
    fetch("/api/chains/groups", { cache: "no-store" }).then(r => r.json()).then(d => { if (alive) setData(d); }).catch(() => {});
    return () => { alive = false; };
  }, [reloadKey]);

  const call = async (body: Record<string, unknown>) => {
    setBusy(true); setError(null);
    try {
      const r = await fetch("/api/chains/groups", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      if (!r.ok) {
        const d = await r.json().catch(() => null);
        setError(typeof d?.error === "string" ? d.error : "save_failed");
        return false;
      }
      onChanged();
      return true;
    } catch { setError("save_failed"); return false; }
    finally { setBusy(false); }
  };

  if (!data) return null;
  if ("needsDbPush" in data) return null;
  const chip: React.CSSProperties = { display: "inline-flex", alignItems: "center", gap: 4, padding: "2px 4px 2px 9px", borderRadius: 999, border: "1px solid var(--color-border)", fontSize: "12px" };
  const iconBtn: React.CSSProperties = { display: "inline-flex", alignItems: "center", justifyContent: "center", width: 22, height: 22, borderRadius: 6, border: "none", background: "transparent", color: "var(--color-text-secondary)", cursor: "pointer" };
  const taken = new Set(data.groups.flatMap(g => g.members.map(m => m.host)));
  const free = (data.rybbitHosts ?? []).filter(h => !taken.has(h));

  return (
    <details className="card" style={{ padding: "12px 16px" }} open={data.groups.length === 0}>
      <summary style={{ cursor: "pointer", fontSize: "14px", fontWeight: 700 }}>{t("chainsManageTitle")} ({data.groups.length})</summary>
      <div style={{ fontSize: "12px", color: "var(--color-text-secondary)", margin: "6px 0 10px", lineHeight: 1.45 }}>{t("chainsManageHint")}</div>
      <datalist id="chains-free-hosts">{free.map(h => <option key={h} value={h} />)}</datalist>

      {data.groups.map(g => (
        <div key={g.id} style={{ padding: "10px 0", borderTop: "1px solid var(--color-border)", display: "flex", flexDirection: "column", gap: 8 }}>
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
            <input className="tool-input" defaultValue={g.name} aria-label={t("chainsName")} style={{ width: "auto", flex: "1 1 180px", padding: "5px 9px", fontWeight: 600 }}
              onBlur={e => { const v = e.target.value.trim(); if (v && v !== g.name) call({ action: "update", id: g.id, name: v }); }} />
            <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: "12px" }} title={t("chainsAutoAddHint")}>
              <input type="checkbox" checked={g.autoAdd} disabled={busy} onChange={e => call({ action: "update", id: g.id, autoAdd: e.target.checked })} />
              {t("chainsAutoAdd")}
            </label>
            <button style={iconBtn} aria-label={t("chainsDelete")} title={t("chainsDelete")} disabled={busy}
              onClick={() => { if (confirm(t("chainsDeleteConfirm"))) call({ action: "delete", id: g.id }); }}>
              <Trash2 size={14} />
            </button>
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
            {g.members.map(m => (
              <span key={m.host} style={chip} title={m.addedBy === "auto" ? t("chainsAutoAdded") : undefined}>
                {m.host}{m.addedBy === "auto" && <span style={{ fontSize: "10px", color: "var(--color-text-secondary)" }}>{t("chainsAutoShort")}</span>}
                <button style={iconBtn} aria-label={`${t("chainsRemoveHost")} ${m.host}`} title={t("chainsRemoveHost")} disabled={busy}
                  onClick={() => call({ action: "remove", id: g.id, host: m.host })}><X size={12} /></button>
              </span>
            ))}
            <form style={{ display: "inline-flex", gap: 4 }} onSubmit={async e => {
              e.preventDefault();
              const host = (adding[g.id] ?? "").trim();
              if (host && await call({ action: "add", id: g.id, host })) setAdding(a => ({ ...a, [g.id]: "" }));
            }}>
              <input className="tool-input" list="chains-free-hosts" placeholder={t("chainsAddHostPlaceholder")} value={adding[g.id] ?? ""}
                onChange={e => setAdding(a => ({ ...a, [g.id]: e.target.value }))} style={{ width: 170, padding: "3px 8px", fontSize: "12px" }} />
              <button type="submit" style={iconBtn} aria-label={t("chainsAddHost")} title={t("chainsAddHost")} disabled={busy}><Plus size={14} /></button>
            </form>
          </div>
        </div>
      ))}

      <form style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", paddingTop: 10, borderTop: "1px solid var(--color-border)" }}
        onSubmit={async e => {
          e.preventDefault();
          const hosts = newHosts.split(/[\s,;]+/).map(s => s.trim()).filter(Boolean);
          if (await call({ action: "create", name: newName, hosts })) { setNewName(""); setNewHosts(""); }
        }}>
        <input className="tool-input" placeholder={t("chainsNewNamePlaceholder")} value={newName} onChange={e => setNewName(e.target.value)} style={{ width: "auto", flex: "1 1 160px", padding: "6px 10px" }} />
        <input className="tool-input" placeholder={t("chainsNewHostsPlaceholder")} value={newHosts} onChange={e => setNewHosts(e.target.value)} style={{ width: "auto", flex: "2 1 240px", padding: "6px 10px" }} />
        <button type="submit" className="pill active" disabled={busy || !newName.trim()}>{t("chainsCreate")}</button>
      </form>
      {data.movesCount > 0 && (
        <div style={{ marginTop: 10, fontSize: "12px", display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
          <span style={{ color: "var(--color-text-secondary)" }}>{t("chainsFromMovesHint")}</span>
          <button className="pill" disabled={busy} onClick={() => call({ action: "fromMoves" })}>{t("chainsFromMoves")}</button>
        </div>
      )}
      {error && <div style={{ marginTop: 8, fontSize: "12px", color: "#EF4444" }}>{t((ERR[error] ?? "annSaveFailed") as never)}</div>}
    </details>
  );
}
