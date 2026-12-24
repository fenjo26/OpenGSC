"use client";

import { useEffect, useState } from "react";
import { Copy, Link2, Loader2, X } from "lucide-react";
import { useLanguage } from "@/lib/i18n/LanguageProvider";

type LinkRow = { id: string; email: string; createdAt: string; expiresAt: string; usedAt: string | null; usedEmail: string | null; expired: boolean };

const DAYS = [1, 7, 30];

async function fetchLinks(): Promise<{ links: LinkRow[]; notMigrated: boolean } | null> {
  try {
    const res = await fetch("/api/settings/google-connect-links", { cache: "no-store" });
    if (!res.ok) return null;
    const body = await res.json() as { links?: Omit<LinkRow, "expired">[]; notMigrated?: boolean };
    const now = Date.now();
    return {
      links: (body.links ?? []).map(l => ({ ...l, expired: !l.usedAt && new Date(l.expiresAt).getTime() <= now })),
      notMigrated: !!body.notMigrated,
    };
  } catch { return null; }
}

/** Settings → My Google Accounts: one-time links a client uses to attach their own account (#46). */
export default function GoogleConnectLinks() {
  const { t } = useLanguage();
  // null = not loaded, or the caller may not manage Google accounts: nothing is rendered then.
  const [links, setLinks] = useState<LinkRow[] | null>(null);
  const [notMigrated, setNotMigrated] = useState(false);
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [days, setDays] = useState(7);
  const [url, setUrl] = useState("");
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const apply = (d: Awaited<ReturnType<typeof fetchLinks>>) => { if (d) { setLinks(d.links); setNotMigrated(d.notMigrated); } };
  useEffect(() => { fetchLinks().then(apply); }, []);

  async function create() {
    setBusy(true); setError(""); setCopied(false);
    try {
      const res = await fetch("/api/settings/google-connect-links", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, days }),
      });
      const body = await res.json();
      if (res.ok) { setUrl(body.url); setEmail(""); apply(await fetchLinks()); }
      else setError(
        body.error === "invalid_email" ? t("connectLinkBadEmail")
          : body.error === "too_many_links" ? t("connectLinkTooMany")
            : body.error === "not_migrated" ? t("connectLinkNotMigrated")
              : t("connectErrFailed"));
    } catch { setError(t("connectErrFailed")); }
    setBusy(false);
  }

  async function remove(id: string) {
    setBusy(true); setError("");
    try {
      const res = await fetch(`/api/settings/google-connect-links?id=${encodeURIComponent(id)}`, { method: "DELETE" });
      if (!res.ok && res.status !== 404) setError(t("connectErrFailed"));
      apply(await fetchLinks());
    } catch { setError(t("connectErrFailed")); }
    setBusy(false);
  }

  async function copy() {
    // Clipboard access needs a secure context; the field stays selectable for plain-http installs.
    try { await navigator.clipboard.writeText(url); setCopied(true); } catch { setCopied(false); }
  }

  if (!links) return null;
  return (
    <div style={{ marginBottom: 16 }}>
      <button onClick={() => setOpen(o => !o)} aria-expanded={open} style={{ ...button, color: "var(--color-text-primary)" }}>
        <Link2 size={13} /> {t("connectLinkButton")}
      </button>
      {open && (
        <div style={{ marginTop: 10, padding: 12, border: "1px solid var(--color-border)", borderRadius: 8, display: "flex", flexDirection: "column", gap: 10 }}>
          <p style={hint}>{t("connectLinkDesc")}</p>
          {notMigrated ? <p style={hint}>{t("connectLinkNotMigrated")}</p> : <>
            <input className="tool-input" type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder={t("connectLinkEmail")} aria-label={t("connectLinkEmail")} />
            <div style={{ display: "flex", gap: 8 }}>
              <select className="tool-input" value={days} onChange={e => setDays(Number(e.target.value))} aria-label={t("connectLinkExpiry")} style={{ flex: 1 }}>
                {DAYS.map(d => <option key={d} value={d}>{t("connectLinkDays").replace("{n}", String(d))}</option>)}
              </select>
              <button onClick={create} disabled={busy} style={{ ...button, background: "var(--color-accent-blue)", color: "var(--color-on-accent)", border: 0 }}>
                {busy && <Loader2 className="spin" size={13} />} {t("connectLinkCreate")}
              </button>
            </div>
          </>}
          {error && <p role="alert" style={{ ...hint, color: "var(--color-accent-red)" }}>{error}</p>}
          {url && <>
            <p style={{ ...hint, fontWeight: 600 }}>{t("connectLinkOnce")}</p>
            <div style={{ display: "flex", gap: 8 }}>
              <input className="tool-input" readOnly value={url} onFocus={e => e.target.select()} aria-label={t("connectLinkOnce")} style={{ flex: 1, minWidth: 0 }} />
              <button onClick={copy} style={{ ...button, color: "var(--color-text-primary)" }}><Copy size={13} /> {copied ? t("connectLinkCopied") : t("connectLinkCopy")}</button>
            </div>
          </>}
          {links.map(l => (
            <div key={l.id} style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 12, color: "var(--color-text-primary)", overflow: "hidden", textOverflow: "ellipsis" }}>{l.usedEmail || l.email || t("connectLinkAnyone")}</div>
                <div style={{ ...hint, fontSize: 11 }}>
                  {l.usedAt ? t("connectLinkUsed").replace("{date}", new Date(l.usedAt).toLocaleDateString())
                    : l.expired ? t("connectLinkExpired")
                      : t("connectLinkUntil").replace("{date}", new Date(l.expiresAt).toLocaleString())}
                </div>
              </div>
              <button onClick={() => remove(l.id)} disabled={busy} style={{ ...button, color: "var(--color-text-secondary)" }}>
                <X size={12} /> {l.usedAt || l.expired ? t("connectLinkClear") : t("connectLinkRevoke")}
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

const hint: React.CSSProperties = { fontSize: 12, lineHeight: 1.55, color: "var(--color-text-secondary)", margin: 0 };
const button: React.CSSProperties = { display: "inline-flex", alignItems: "center", gap: 5, padding: "7px 12px", borderRadius: 8, fontSize: 12, fontWeight: 600, background: "transparent", border: "1px solid var(--color-border)", cursor: "pointer", whiteSpace: "nowrap" };
