"use client";
// Settings → AI Models → the assistant's card: the owner's instance switch, and what the chat
// runs on. The model itself is picked one block below, in the per-task table — this card only
// says which provider and model that resolves to, so "why is the chat using this one?" has an
// answer on the same screen.

import { useEffect, useState } from "react";
import { MessageSquarePlus, Sparkles } from "lucide-react";
import type { AssistantStatus } from "@/lib/assistant/service";
import { AI_PROVIDER_NAMES } from "@/lib/seo/keys";
import { useLanguage } from "@/lib/i18n/LanguageProvider";

export default function AssistantSettings() {
  const { t } = useLanguage();
  const [status, setStatus] = useState<AssistantStatus | null>(null);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/assistant?action=status", { cache: "no-store" })
      .then(r => (r.ok ? r.json() : null))
      .then(d => { if (!cancelled && d) setStatus(d); })
      .catch(() => { /* the card simply shows nothing until it knows */ });
    return () => { cancelled = true; };
  }, []);

  const toggle = async () => {
    if (!status || saving) return;
    setSaving(true);
    setProblem(null);
    try {
      const res = await fetch("/api/assistant", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "settings", enabled: !status.enabled }),
      });
      const data = res.ok ? await res.json() : null;
      if (data) setStatus(data);
      else setProblem(t("asstSetToggleDenied"));
    } catch {
      setProblem(t("asstErrorNetwork"));
    } finally {
      setSaving(false);
    }
  };

  const row = (label: string, desc: string) => (
    <div style={{ minWidth: 0 }}>
      <div style={{ fontSize: "13px", fontWeight: 600, color: "var(--color-text-primary)" }}>{label}</div>
      <div style={{ fontSize: "12px", color: "var(--color-text-secondary)", marginTop: 2 }}>{desc}</div>
    </div>
  );

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }} data-testid="asst-settings">
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 14 }}>
        {row(t("asstSetEnabled"), t("asstSetEnabledDesc"))}
        {status && (
          <button
            type="button" onClick={toggle} disabled={!status.canToggle || saving} aria-checked={status.enabled} role="switch"
            data-testid="asst-toggle" title={status.canToggle ? undefined : t("asstSetToggleDenied")}
            style={{ width: 42, height: 24, borderRadius: 999, flexShrink: 0, border: "none", background: status.enabled ? "var(--color-accent-green)" : "var(--color-border)", position: "relative", cursor: status.canToggle && !saving ? "pointer" : "default", opacity: status.canToggle ? 1 : 0.6, transition: "background 0.15s" }}
          >
            <span style={{ position: "absolute", top: 2, left: status.enabled ? 20 : 2, width: 20, height: 20, borderRadius: "50%", background: "#fff", transition: "left 0.15s", boxShadow: "0 1px 3px rgba(0,0,0,0.3)" }} />
          </button>
        )}
      </div>

      {status && (
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 14 }}>
          {row(
            t("asstSetRunsOn"),
            status.configured
              ? `${AI_PROVIDER_NAMES[status.provider] || status.provider} · ${status.model || t("seoModelBadgeProviderDefault")}`
              : t("asstNotConfiguredText"),
          )}
          {status.enabled && status.allowed && (
            <button
              type="button" data-testid="asst-open-chat"
              onClick={() => window.dispatchEvent(new CustomEvent("opengsc:assistant-ask"))}
              style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "6px 12px", borderRadius: 8, border: "1px solid var(--color-border)", background: "var(--color-bg)", color: "var(--color-accent-blue)", fontSize: 12, fontWeight: 600, cursor: "pointer", flexShrink: 0 }}
            >
              <MessageSquarePlus size={14} /> {t("asstSetOpen")}
            </button>
          )}
        </div>
      )}

      <div style={{ display: "flex", alignItems: "flex-start", gap: 8, fontSize: 12, color: "var(--color-text-secondary)" }}>
        <Sparkles size={14} style={{ flexShrink: 0, marginTop: 1, color: "#8B5CF6" }} />
        <span>{t("asstSetRunsOnDesc")}</span>
      </div>

      {problem && <div role="alert" style={{ fontSize: 12, color: "var(--color-danger)" }}>{problem}</div>}
    </div>
  );
}
