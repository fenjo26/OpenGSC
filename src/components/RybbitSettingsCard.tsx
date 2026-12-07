"use client";

// Settings → Integrations: connect the operator's own Rybbit (self-hosted web analytics). Its hourly
// numbers drive the Rybbit view of /chains and the switch detector. Editing needs manageSecrets —
// the server answers 403 otherwise and the card says so.

import { useEffect, useState } from "react";
import { Activity } from "lucide-react";
import { useLanguage } from "@/lib/i18n/LanguageProvider";

type View = { configured: boolean; url: string | null; keyPreview: string | null };

export default function RybbitSettingsCard() {
  const { t } = useLanguage();
  const [view, setView] = useState<View | null>(null);
  const [url, setUrl] = useState("");
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    fetch("/api/settings/rybbit", { cache: "no-store" }).then(r => (r.ok ? r.json() : null)).then((d: View | null) => {
      if (d) { setView(d); setUrl(d.url ?? ""); }
    }).catch(() => {});
  }, []);

  const err = (code: string) => t(`rybbitErr_${code}` as never);
  const run = async (method: "PUT" | "POST" | "DELETE") => {
    setBusy(true); setMsg(null);
    try {
      const r = await fetch("/api/settings/rybbit", { method, headers: { "Content-Type": "application/json" }, body: method === "DELETE" ? undefined : JSON.stringify({ url, key }) });
      const d = await r.json().catch(() => ({}));
      if (r.status === 403) setMsg({ ok: false, text: t("rybbitNoRights") });
      else if (method === "POST") {
        setMsg(d.ok
          ? { ok: true, text: t("rybbitTestOk").replace("{orgs}", String(d.organizations)).replace("{sites}", String(d.sites)) }
          : { ok: false, text: err(d.error ?? "unreachable") });
      } else if (!r.ok) setMsg({ ok: false, text: err(d.error ?? "unreachable") });
      else {
        setView(d); setKey("");
        if (method === "DELETE") setUrl("");
        setMsg({ ok: true, text: t(method === "DELETE" ? "rybbitDisconnected" : "rybbitSaved") });
      }
    } catch { setMsg({ ok: false, text: err("unreachable") }); }
    setBusy(false);
  };

  const field: React.CSSProperties = { width: "auto", flex: "1 1 220px", padding: "7px 10px" };
  return (
    <div className="card" style={{ padding: "18px 20px" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 6 }}>
        <Activity size={17} color="#10B981" />
        <span style={{ fontSize: "15px", fontWeight: 700 }}>Rybbit</span>
        <span className="pill" style={{ padding: "2px 10px", fontSize: "11px", cursor: "default" }}>
          {view?.configured ? `✓ ${view.url}` : t("rybbitNotConnected")}
        </span>
      </div>
      <div style={{ fontSize: "12px", color: "var(--color-text-secondary)", lineHeight: 1.5, marginBottom: 4 }}>{t("rybbitHint")}</div>
      <div style={{ fontSize: "12px", color: "var(--color-text-secondary)", lineHeight: 1.5, marginBottom: 10 }}>{t("rybbitCloudHint")}</div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
        <input className="tool-input" style={field} placeholder="https://analytics.example.com" value={url} onChange={e => setUrl(e.target.value)} aria-label={t("rybbitUrl")} />
        <input className="tool-input" style={field} type="password" autoComplete="off" value={key} onChange={e => setKey(e.target.value)} aria-label={t("rybbitKey")}
          placeholder={view?.keyPreview ? t("rybbitKeySaved").replace("{k}", view.keyPreview) : t("rybbitKey")} />
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 10, alignItems: "center" }}>
        <button className="pill active" disabled={busy} onClick={() => run("PUT")}>{t("rybbitSave")}</button>
        <button className="pill" disabled={busy} onClick={() => run("POST")}>{t("rybbitTest")}</button>
        {view?.configured && <button className="pill" disabled={busy} onClick={() => { if (confirm(t("rybbitDisconnectConfirm"))) run("DELETE"); }}>{t("rybbitDisconnect")}</button>}
        {msg && <span style={{ fontSize: "12px", color: msg.ok ? "#10B981" : "#EF4444" }}>{msg.text}</span>}
      </div>
    </div>
  );
}
