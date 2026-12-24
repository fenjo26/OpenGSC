"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { AlertCircle, CheckCircle2, Loader2, ShieldCheck } from "lucide-react";
import { useLanguage } from "@/lib/i18n/LanguageProvider";

type TKey = Parameters<ReturnType<typeof useLanguage>["t"]>[0];
type Info = { requester: string; requesterEmail: string | null; email: string | null; expiresAt: string };

const MESSAGES: Record<string, TKey> = {
  invalid: "connectErrInvalid",
  state: "connectErrState",
  denied: "connectErrDenied",
  wrong_account: "connectErrWrongAccount",
  no_access: "connectErrNoAccess",
  rate_limited: "connectErrRateLimited",
  failed: "connectErrFailed",
};

const post = (path: string, token: string) =>
  fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token }) });

/**
 * What a client sees when they open a one-time connect link (issue #46). They have no OpenGSC
 * account and do not get one: the page says who is asking and for what, then hands over to Google.
 */
function ConnectCard() {
  const { t } = useLanguage();
  const params = useSearchParams();
  const token = params.get("token") ?? "";
  const status = params.get("status") ?? "";
  const [info, setInfo] = useState<Info | null>(null);
  const [error, setError] = useState(status && status !== "connected" ? status : token ? "" : "invalid");
  const [loading, setLoading] = useState(!!token && status !== "connected");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!token || status === "connected") return;
    post("/api/connect-google", token)
      .then(async res => {
        const body = await res.json();
        if (res.ok) setInfo(body); else setError(body.error || "failed");
      })
      .catch(() => setError("failed"))
      .finally(() => setLoading(false));
  }, [token, status]);

  async function start() {
    setBusy(true); setError("");
    try {
      const res = await post("/api/connect-google/start", token);
      const body = await res.json();
      if (res.ok && body.url) { window.location.assign(body.url); return; }
      setError(body.error || "failed");
    } catch { setError("failed"); }
    setBusy(false);
  }

  if (status === "connected") return <>
    <h1 style={title}><CheckCircle2 size={20} color="var(--color-accent-green)" /> {t("connectDoneTitle")}</h1>
    <p style={text}>{t("connectDoneBody")}</p>
  </>;
  if (loading) return <Loader2 className="spin" size={18} />;

  return <>
    <h1 style={title}>{t("connectTitle")}</h1>
    {error && <p role="alert" style={{ ...text, display: "flex", gap: 8, color: "var(--color-accent-red)" }}>
      <AlertCircle size={16} style={{ flexShrink: 0, marginTop: 2 }} /> {t(MESSAGES[error] ?? "connectErrFailed")}
    </p>}
    {info && <>
      <p style={text}>{t("connectAsks").replace("{name}", () => info.requester)}</p>
      {info.requesterEmail && info.requesterEmail !== info.requester && <p style={{ ...text, fontSize: 12 }}>{info.requesterEmail}</p>}
      <ul style={{ ...text, paddingLeft: 18, margin: 0 }}>
        <li>{t("connectScopeGsc")}</li>
        <li>{t("connectScopeGa4")}</li>
      </ul>
      <p style={text}>{t("connectSafety")}</p>
      {info.email && <p style={text}>{t("connectOnlyEmail").replace("{email}", () => info.email ?? "")}</p>}
      <button style={{ ...primary, opacity: busy ? 0.7 : 1 }} disabled={busy} onClick={start}>
        {busy ? <Loader2 className="spin" size={15} /> : <ShieldCheck size={15} />} {t("connectContinue")}
      </button>
      <p style={{ ...text, fontSize: 12 }}>
        {t("connectRevokeHint")}{" "}
        <a href="https://myaccount.google.com/connections" target="_blank" rel="noreferrer" style={{ color: "var(--color-accent-blue)" }}>myaccount.google.com</a>
      </p>
    </>}
  </>;
}

export default function ConnectPage() {
  return <div style={{ minHeight: "100vh", background: "var(--color-bg)", display: "grid", placeItems: "center", padding: 20 }}>
    <div style={{ width: "min(460px,100%)", background: "var(--color-card)", border: "1px solid var(--color-border)", borderRadius: 14, padding: 26, display: "flex", flexDirection: "column", gap: 14 }}>
      <div style={{ fontSize: 13, fontWeight: 700, color: "var(--color-text-secondary)" }}>OpenGSC</div>
      <Suspense fallback={<Loader2 className="spin" size={18} />}><ConnectCard /></Suspense>
    </div>
  </div>;
}

const title: React.CSSProperties = { fontSize: 20, margin: 0, color: "var(--color-text-primary)", display: "flex", alignItems: "center", gap: 8 };
const text: React.CSSProperties = { fontSize: 14, lineHeight: 1.55, color: "var(--color-text-secondary)", margin: 0, overflowWrap: "anywhere" };
const primary: React.CSSProperties = { display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 8, padding: "11px 16px", borderRadius: 9, border: 0, background: "var(--color-accent-blue)", color: "var(--color-on-accent)", fontSize: 14, fontWeight: 700, cursor: "pointer" };
