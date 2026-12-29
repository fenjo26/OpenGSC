"use client";

import { usePathname, useRouter } from "next/navigation";
import PasswordChangeGate from "@/components/PasswordChangeGate";
import { useSession, signOut } from "next-auth/react";
import { useState, useEffect, useRef, Suspense } from "react";
import { LogOut, Sparkles, Globe, Newspaper, LayoutDashboard, TrendingUp, Anchor, BarChart2, Radar, Server, ClipboardCheck, Menu, Boxes, Waves, FileText, Inbox, ChevronDown, Link2, Send, Network, Recycle, SearchCheck, ArrowLeftRight, Bot } from "lucide-react";
import { usePrivacy } from "@/lib/PrivacyContext";
import { useTheme } from "@/lib/ThemeContext";
import { useLayout } from "@/lib/LayoutContext";
import { useLanguage } from "@/lib/i18n/LanguageProvider";
import { aparserConfiguredLocally, isAparserConfigured, resetAparserConfiguredCache } from "@/lib/seo/aparserConfigured";
import UpdateBanner from "@/components/UpdateBanner";
import SchemaBanner from "@/components/SchemaBanner";
import { DONATION_LINKS, RECOMMENDED_PROGRAMS, SUPPORT_PARTNERS, USDT_ADDRESS } from "@/lib/partners";
import AssistantDock from "@/components/assistant/AssistantDock";

// ─── Popup menu helpers ───────────────────────────────────────────────────────
function MenuItem({ icon, label, onClick }: { icon: string; label: string; onClick?: () => void }) {
  return (
    <button onClick={onClick} className="menu-item" style={{
      display: "flex", alignItems: "center", gap: "10px",
      padding: "9px 16px", fontSize: "13px", color: "var(--color-text-secondary)",
      width: "100%", background: "transparent", border: "none", cursor: "pointer",
    }}>
      <span style={{ fontSize: "14px", width: "18px", textAlign: "center" }}>{icon}</span>
      {label}
    </button>
  );
}

// Small version/status footer for the user menu. Fetches /api/system/version once and shows
// the current git commit + whether the server is up to date or a newer version exists on the
// repo. Confirms at a glance that update-detection is wired up (independent of pm2's version col).
function VersionInfo() {
  const { t } = useLanguage();
  const [info, setInfo] = useState<null | { isGit?: boolean; updateAvailable?: boolean; local?: string; behind?: number; version?: string }>(null);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    let cancelled = false;
    fetch("/api/system/version")
      .then(r => (r.ok ? r.json() : null))
      .then(d => { if (!cancelled) { setInfo(d); setLoaded(true); } })
      .catch(() => { if (!cancelled) setLoaded(true); });
    return () => { cancelled = true; };
  }, []);

  const commit = info?.local ? String(info.local).slice(0, 7) : "";
  const version = info?.version ? `v${info.version}` : "";
  let status = t("versionChecking");
  let color = "var(--color-text-secondary)";
  if (loaded) {
    if (info?.isGit === false) { status = t("versionDocker"); }
    else if (info?.updateAvailable) { status = `${t("versionUpdate")}${info.behind ? ` (${info.behind})` : ""}`; color = "var(--color-accent-blue)"; }
    else { status = t("versionLatest"); color = "var(--color-accent-green)"; }
  }
  return (
    <div style={{ padding: "8px 16px", fontSize: "11px", color: "var(--color-text-secondary)", display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
      <span style={{ fontWeight: 600 }}>{t("versionCurrent")}</span>
      {version && <span style={{ color: "var(--color-text-primary)", fontWeight: 700 }}>{version}</span>}
      {commit && <code style={{ color: "var(--color-text-secondary)", opacity: 0.7 }}>{commit}</code>}
      <span style={{ flex: 1 }} />
      <span style={{ color, fontWeight: 600 }}>{status}</span>
    </div>
  );
}

// ─── Feedback / Help modal ────────────────────────────────────────────────────
// The partner list and the donation address live in src/lib/partners.ts — the same
// data drives the compact logo wall here and the full /partners page.

function FeedbackModal({ mode, onClose }: { mode: "feedback" | "thanks"; onClose: () => void }) {
  const { t, language } = useLanguage();
  const router = useRouter();
  const [text, setText] = useState("");
  const [sent, setSent] = useState(false);
  const [copied, setCopied] = useState(false);

  const handleSend = () => {
    const msg = encodeURIComponent(`[Feedback] ${text}`);
    window.open(`https://t.me/fenjo26?text=${msg}`, "_blank");
    setSent(true);
  };

  const handleCopy = () => {
    navigator.clipboard.writeText(USDT_ADDRESS).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  };

  return (
    <>
      {/* Backdrop */}
      <div
        onClick={onClose}
        style={{
          position: "fixed", inset: 0, zIndex: 100,
          background: "rgba(0,0,0,0.55)", backdropFilter: "blur(2px)",
        }}
      />
      {/* Panel */}
      <div style={{
        position: "fixed", top: "50%", left: "50%",
        transform: "translate(-50%, -50%)",
        zIndex: 101,
        width: "420px", maxWidth: "calc(100vw - 32px)",
        // The thanks mode (story + USDT + partner wall) is taller than short
        // viewports — clamp the panel and let the body scroll under the header.
        maxHeight: "calc(100vh - 48px)",
        display: "flex", flexDirection: "column",
        background: "var(--color-card)",
        border: "1px solid var(--color-border)",
        borderRadius: "16px",
        boxShadow: "0 24px 64px rgba(0,0,0,0.6)",
        overflow: "hidden",
      }}>
        {/* Header */}
        <div style={{
          padding: "20px 24px 16px",
          borderBottom: "1px solid var(--color-border)",
          display: "flex", alignItems: "center", justifyContent: "space-between",
        }}>
          <div>
            <div style={{ fontSize: "16px", fontWeight: 700, color: "var(--color-text-primary)" }}>
              {mode === "feedback" ? t("modalFeedbackTitle") : t("modalThanksTitle")}
            </div>
            <div style={{ fontSize: "12px", color: "var(--color-text-secondary)", marginTop: "2px" }}>
              {mode === "feedback" ? t("modalFeedbackSubtitle") : t("modalThanksSubtitle")}
            </div>
          </div>
          <button onClick={onClose} style={{
            width: "28px", height: "28px", borderRadius: "50%",
            background: "rgba(255,255,255,0.06)", border: "none",
            cursor: "pointer", fontSize: "14px", color: "var(--color-text-secondary)",
            display: "flex", alignItems: "center", justifyContent: "center",
          }}>✕</button>
        </div>

        {/* Body */}
        <div style={{ padding: "20px 24px 24px", overflowY: "auto", minHeight: 0 }}>

          {/* ── FEEDBACK MODE ── */}
          {mode === "feedback" && (
            sent ? (
              <div style={{ textAlign: "center", padding: "16px 0" }}>
                <div style={{ fontSize: "32px", marginBottom: "10px" }}>🎉</div>
                <div style={{ fontSize: "15px", fontWeight: 600, color: "var(--color-text-primary)" }}>
                  {t("telegramOpened")}
                </div>
                <div style={{ fontSize: "13px", color: "var(--color-text-secondary)", marginTop: "6px" }}>
                  {t("telegramPreFilled")}
                </div>
                <button onClick={onClose} style={{
                  marginTop: "20px", padding: "9px 24px",
                  background: "var(--color-accent-purple)", color: "#fff",
                  border: "none", borderRadius: "8px", fontSize: "13px", fontWeight: 600,
                  cursor: "pointer",
                }}>{t("close")}</button>
              </div>
            ) : (
              <>
                <a
                  href="https://t.me/fenjo26"
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{
                    display: "flex", alignItems: "center", gap: "10px",
                    padding: "12px 14px", borderRadius: "10px",
                    background: "rgba(37,166,217,0.08)",
                    border: "1px solid rgba(37,166,217,0.2)",
                    textDecoration: "none", marginBottom: "16px",
                    transition: "background 0.15s",
                  }}
                  onMouseOver={e => (e.currentTarget.style.background = "rgba(37,166,217,0.14)")}
                  onMouseOut={e => (e.currentTarget.style.background = "rgba(37,166,217,0.08)")}
                >
                  <span style={{ fontSize: "20px" }}>✈️</span>
                  <div>
                    <div style={{ fontSize: "13px", fontWeight: 600, color: "#29acd9" }}>@fenjo26</div>
                    <div style={{ fontSize: "11px", color: "var(--color-text-secondary)" }}>{t("feedbackTelegramHint")}</div>
                  </div>
                  <span style={{ marginLeft: "auto", fontSize: "12px", color: "var(--color-text-secondary)" }}>↗</span>
                </a>
                <textarea
                  value={text}
                  onChange={e => setText(e.target.value)}
                  placeholder={t("feedbackPlaceholder")}
                  rows={4}
                  style={{
                    width: "100%", resize: "none",
                    background: "rgba(255,255,255,0.04)",
                    border: "1px solid var(--color-border)",
                    borderRadius: "10px", padding: "12px 14px",
                    fontSize: "13px", color: "var(--color-text-primary)",
                    fontFamily: "inherit", outline: "none", lineHeight: "1.5",
                    transition: "border-color 0.15s",
                  }}
                  onFocus={e => (e.currentTarget.style.borderColor = "var(--color-accent-purple)")}
                  onBlur={e => (e.currentTarget.style.borderColor = "var(--color-border)")}
                />
                <div style={{ fontSize: "11px", color: "var(--color-text-secondary)", marginTop: "6px", marginBottom: "16px" }}>
                  {t("feedbackHint")}
                </div>
                <div style={{ display: "flex", gap: "10px" }}>
                  <button onClick={onClose} style={{
                    flex: 1, padding: "9px",
                    background: "rgba(255,255,255,0.05)",
                    border: "1px solid var(--color-border)",
                    borderRadius: "8px", fontSize: "13px",
                    color: "var(--color-text-secondary)", cursor: "pointer",
                  }}>{t("cancel")}</button>
                  <button
                    onClick={handleSend}
                    disabled={!text.trim()}
                    style={{
                      flex: 2, padding: "9px",
                      background: text.trim() ? "var(--color-accent-purple)" : "rgba(139,92,246,0.3)",
                      border: "none", borderRadius: "8px",
                      fontSize: "13px", fontWeight: 600, color: "#fff",
                      cursor: text.trim() ? "pointer" : "not-allowed",
                      transition: "background 0.15s",
                    }}
                  >{t("sendFeedback")}</button>
                </div>
              </>
            )
          )}

          {/* ── THANKS / DONATE MODE ── */}
          {mode === "thanks" && (
            <>
              {/* Story */}
              <div style={{
                padding: "14px 16px", borderRadius: "10px",
                background: "rgba(139,92,246,0.07)",
                border: "1px solid rgba(139,92,246,0.18)",
                marginBottom: "20px",
              }}>
                <div style={{ fontSize: "22px", marginBottom: "8px" }}>👋</div>
                <div style={{ fontSize: "13px", color: "var(--color-text-primary)", lineHeight: "1.6", fontWeight: 500 }}>
                  {t("devStory")}
                </div>
                <div style={{ fontSize: "12px", color: "var(--color-text-secondary)", lineHeight: "1.6", marginTop: "6px" }}>
                  {t("devStoryDetail")}
                </div>
              </div>

              {/* USDT block */}
              <div style={{ marginBottom: "8px" }}>
                <div style={{ fontSize: "11px", fontWeight: 600, color: "var(--color-text-secondary)", textTransform: "uppercase", letterSpacing: "0.06em", marginBottom: "8px" }}>
                  USDT · TRC-20 (Tron network)
                </div>
                <div style={{
                  display: "flex", alignItems: "center", gap: "8px",
                  padding: "11px 14px",
                  background: "rgba(255,255,255,0.04)",
                  border: "1px solid var(--color-border)",
                  borderRadius: "10px",
                }}>
                  <span style={{ fontSize: "18px" }}>💚</span>
                  <code style={{
                    flex: 1, fontSize: "11.5px",
                    color: "var(--color-text-primary)",
                    fontFamily: "monospace", wordBreak: "break-all",
                    lineHeight: "1.4",
                  }}>
                    {USDT_ADDRESS}
                  </code>
                  <button
                    onClick={handleCopy}
                    style={{
                      flexShrink: 0,
                      padding: "5px 12px",
                      borderRadius: "6px",
                      background: copied ? "rgba(16,185,129,0.15)" : "rgba(255,255,255,0.07)",
                      border: `1px solid ${copied ? "rgba(16,185,129,0.4)" : "var(--color-border)"}`,
                      fontSize: "11px", fontWeight: 600,
                      color: copied ? "#10B981" : "var(--color-text-secondary)",
                      cursor: "pointer", transition: "all 0.2s",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {copied ? "✓ Copied" : "Copy"}
                  </button>
                </div>
                <div style={{ fontSize: "11px", color: "var(--color-text-secondary)", marginTop: "6px" }}>
                  {t("usdtNote")}
                </div>
              </div>

              {/* Card / PayPal / GitHub Sponsors */}
              <div style={{ marginTop: "16px" }}>
                <div style={{ fontSize: "11px", fontWeight: 600, color: "var(--color-text-secondary)", textTransform: "uppercase", letterSpacing: "0.06em", marginBottom: "8px" }}>
                  {t("donateOtherTitle")}
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: "8px" }}>
                  {DONATION_LINKS.map(d => (
                    <a
                      key={d.id}
                      href={d.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      title={t(`donate${d.id}Desc`)}
                      style={{
                        display: "flex", alignItems: "center", justifyContent: "center", gap: "6px",
                        padding: "9px 6px", borderRadius: "8px",
                        background: "rgba(255,255,255,0.04)",
                        border: "1px solid var(--color-border)",
                        fontSize: "12px", fontWeight: 600, color: "var(--color-text-primary)",
                        textDecoration: "none", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
                        transition: "border-color 0.15s",
                      }}
                      onMouseOver={e => (e.currentTarget.style.borderColor = "var(--color-accent-purple)")}
                      onMouseOut={e => (e.currentTarget.style.borderColor = "var(--color-border)")}
                    >
                      <span aria-hidden="true">{d.icon}</span>{d.id === "Github" ? "GitHub" : d.name}
                    </a>
                  ))}
                </div>
              </div>

              {/* Recommended affiliate programs — logos only here; descriptions on /partners. */}
              <div style={{ marginTop: "20px" }}>
                <div style={{ fontSize: "11px", fontWeight: 600, color: "var(--color-text-secondary)", textTransform: "uppercase", letterSpacing: "0.06em", marginBottom: "8px" }}>
                  {t("recProgramsTitle")}
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: "8px" }}>
                  {RECOMMENDED_PROGRAMS.map(p => (
                    <a
                      key={p.id}
                      href={p.href}
                      target="_blank"
                      rel="sponsored noopener noreferrer"
                      title={`${p.name} — ${t(`recProg${p.id}Tag`)}`}
                      style={{
                        width: "92px", height: "44px", borderRadius: "8px",
                        background: "#ffffff",
                        border: "1px solid var(--color-border)",
                        display: "flex", alignItems: "center", justifyContent: "center",
                        textDecoration: "none",
                        transition: "border-color 0.15s",
                      }}
                      onMouseOver={e => (e.currentTarget.style.borderColor = "var(--color-accent-purple)")}
                      onMouseOut={e => (e.currentTarget.style.borderColor = "var(--color-border)")}
                    >
                      <img src={p.logo} alt={p.name} style={{ display: "block", ...p.imgStyle }} />
                    </a>
                  ))}
                </div>
              </div>

              {/* Partners — compact logo wall. The list outgrew the modal at 11 partners,
                  so descriptions and running promos live on /partners; this grid only
                  keeps the partners one click away from the support view. */}
              <div style={{ marginTop: "20px" }}>
                <div style={{ fontSize: "11px", fontWeight: 600, color: "var(--color-text-secondary)", textTransform: "uppercase", letterSpacing: "0.06em", marginBottom: "8px" }}>
                  {t("partnersTitle")}
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: "8px" }}>
                  {SUPPORT_PARTNERS.map(p => (
                    <a
                      key={p.id}
                      href={(language === "ru" && p.hrefRu) || p.href}
                      target="_blank"
                      rel={p.rel ?? "noopener noreferrer"}
                      title={p.promo ? `${p.name} — ${t(p.promo)}` : p.name}
                      style={{
                        position: "relative",
                        width: "92px", height: "44px", borderRadius: "8px",
                        background: p.tileBg,
                        border: "1px solid var(--color-border)",
                        display: "flex", alignItems: "center", justifyContent: "center",
                        textDecoration: "none",
                        transition: "border-color 0.15s",
                      }}
                      onMouseOver={e => (e.currentTarget.style.borderColor = "var(--color-accent-purple)")}
                      onMouseOut={e => (e.currentTarget.style.borderColor = "var(--color-border)")}
                    >
                      <img src={p.logo} alt={p.name} style={{ display: "block", ...p.imgStyle }} />
                      {p.promo && (
                        <span style={{
                          position: "absolute", top: "-6px", right: "-6px",
                          width: "16px", height: "16px", borderRadius: "50%",
                          background: "#f59e0b", fontSize: "9px", lineHeight: "16px", textAlign: "center",
                          boxShadow: "0 0 0 2px var(--color-card)",
                        }}>🔥</span>
                      )}
                    </a>
                  ))}
                </div>
                <button onClick={() => { onClose(); router.push("/partners"); }} style={{
                  marginTop: "12px", width: "100%", padding: "9px",
                  background: "rgba(139,92,246,0.12)",
                  border: "1px solid rgba(139,92,246,0.3)",
                  borderRadius: "8px", fontSize: "12.5px", fontWeight: 600,
                  color: "var(--color-accent-purple)", cursor: "pointer",
                }}>{t("partnersOpenPage")}</button>
              </div>

              <div style={{ height: "1px", background: "var(--color-border)", margin: "16px 0" }} />

              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                <div style={{ fontSize: "12px", color: "var(--color-text-secondary)" }}>
                  {t("thankYou")}
                </div>
                <button onClick={onClose} style={{
                  padding: "7px 20px",
                  background: "var(--color-accent-purple)", color: "#fff",
                  border: "none", borderRadius: "8px",
                  fontSize: "13px", fontWeight: 600, cursor: "pointer",
                }}>{t("close")}</button>
              </div>
            </>
          )}
        </div>
      </div>
    </>
  );
}

// ─── Chrome Extension modal ───────────────────────────────────────────────────
// ─── Navigation items ────────────────────────────────────────────────────────
/**
 * The item list is read by two components now — the horizontal bar and the mobile
 * sheet — so it lives in a hook instead of inside one of them. Duplicating ten
 * entries across two renderers is how a nav item ends up existing on desktop and
 * not on a phone.
 *
 * A-Parser is the only nav item that can be absent, and the reason is that it is the only one
 * that depends on hardware the app cannot provide. Everything else in this bar works out of
 * the box; a permanent eighth entry whose page can only ever say "not configured" costs every
 * user attention to buy nothing. It appears the moment a connection is saved.
 */
export interface NavItem {
  href: string;
  label: string;
  key: string;
  exact?: boolean;
  icon: React.ReactNode;
  /** Items sharing a group collapse into one dropdown in the top bar (and one titled section in
   *  the mobile sheet). Ungrouped items stay top-level. The group sits where its first item is. */
  group?: NavGroupKey;
}

type NavGroupKey = "analytics" | "monitoring" | "recon" | "network" | "clients";

// 14 destinations stopped fitting one row even at 2000px. Grouped by what the page looks at:
// analytics — this instance's own GSC data; monitoring — things that change over time and get
// watched; recon — somebody else's sites, looked at and nothing more; network — the link network
// being built (drops bought, doorways served, links bought and published), in working order;
// clients — what goes out to customers.
const NAV_GROUPS: Record<NavGroupKey, { labelKey: string; icon: React.ReactNode }> = {
  analytics: { labelKey: "navGroupAnalytics", icon: <TrendingUp size={14} /> },
  monitoring: { labelKey: "navGroupMonitoring", icon: <Waves size={14} /> },
  recon: { labelKey: "navGroupRecon", icon: <Radar size={14} /> },
  network: { labelKey: "navGroupNetwork", icon: <Network size={14} /> },
  clients: { labelKey: "navGroupClients", icon: <Inbox size={14} /> },
};

function useNavItems(): NavItem[] {
  const { t } = useLanguage();

  const [hasAparser, setHasAparser] = useState(false);
  useEffect(() => {
    let alive = true;
    const read = () => {
      // The local answer is synchronous, so a browser that has the settings renders the item
      // with no request and no flicker.
      const local = aparserConfiguredLocally();
      setHasAparser(local);
      if (local) return;
      // It is not, though, the only way an instance can be configured: the env vars win over the
      // settings value server-side, and a Docker deployment is told to use them. Asking the
      // server is what keeps the recommended setup from having an invisible menu entry.
      void isAparserConfigured().then(ok => { if (alive && ok) setHasAparser(true); });
    };
    read();
    // Settings write straight to localStorage; this is the same event SeoKeysSync fires after a
    // restore, so the item also appears on a machine that has just pulled the backup.
    const reread = () => { resetAparserConfiguredCache(); read(); };
    window.addEventListener("seo-keys-restored", reread);
    window.addEventListener("storage", reread);
    return () => {
      alive = false;
      window.removeEventListener("seo-keys-restored", reread);
      window.removeEventListener("storage", reread);
    };
  }, []);

  return [
    { href: "/", label: t("menuDashboard"), key: "sites", exact: true, icon: <LayoutDashboard size={14} /> },
    { href: "/striking", label: t("menuStriking"), key: "striking", icon: <TrendingUp size={14} />, group: "analytics" as const },
    { href: "/cannibalization", label: t("menuCannibalization"), key: "cannibalization", icon: <Anchor size={14} />, group: "analytics" as const },
    { href: "/decay", label: t("menuDecay"), key: "decay", icon: <BarChart2 size={14} />, group: "analytics" as const },
    // Clicks Search Console attributes to AI Overviews / AI Mode, synced locally like the rest.
    { href: "/ai-traffic", label: t("menuAiTraffic"), key: "ai-traffic", icon: <Bot size={14} />, group: "analytics" as const },
    // Fourth portfolio-wide report, next to the three above: the per-site history stays in
    // each site's Audit tab, this is the workspace view (every run, plus never-audited sites).
    { href: "/audits", label: t("menuAudits"), key: "audits", icon: <ClipboardCheck size={14} />, group: "analytics" as const },
    // Competitors and Demand are not here: both live under SEO Tools. Everything in this bar
    // reads data the instance already holds; those two buy data from outside it, which is the
    // line SEO Tools draws.
    { href: "/seo-tools", label: t("seoNavTitle"), key: "seo-tools", icon: <Sparkles size={14} /> },
    // Sits next to the portfolio tools but points outward: everything above reads this instance's
    // own data, this one looks at somebody else's site.
    { href: "/crawler", label: t("crawlerNavTitle"), key: "crawler", icon: <Radar size={14} />, group: "recon" as const },
    // ─── network: the link network, in the order the work happens ───────────────────────
    // Drops first: find and buy the domains the network is built from.
    { href: "/drops", label: t("dropsNavTitle"), key: "drops", icon: <Boxes size={14} />, group: "network" as const },
    // Restore a drop from Wayback and inject money-site links into its real content — the
    // thing a bought drop becomes before it serves. Between buying (/drops) and serving (/indexer).
    { href: "/pbn", label: t("pbnNavTitle"), key: "pbn", icon: <Recycle size={14} />, group: "network" as const },
    // Chains: the network's slots and which of their domains carries the traffic right now — hour by
    // hour from Rybbit, with the switches the detector found. Where a served domain is watched.
    { href: "/chains", label: t("chainsNavTitle"), key: "chains", icon: <ArrowLeftRight size={14} />, group: "network" as const },
    // Then serve them: the doorways and the bot log.
    { href: "/indexer", label: t("indexerNavTitle"), key: "indexer", icon: <Globe size={14} />, group: "network" as const },
    // Bought links: money leaves for somebody else's placements, and the striking table's buy
    // buttons lead here for the history. Always visible, like /serp-monitor:
    // the page explains what is missing instead of the feature looking absent.
    { href: "/magiclinks", label: t("mlNavTitle"), key: "magiclinks", icon: <Link2 size={14} />, group: "network" as const },
    // Verify what the network produced: are the pages — own sites' URLs or the donors bought
    // above — actually in Google's index? A paid queued run (site: SERP or XML River), and the
    // not-found list pushes back into the indexers above in one click.
    { href: "/index-check", label: t("icNavTitle"), key: "index-check", icon: <SearchCheck size={14} />, group: "network" as const },
    // The other side of the same coin as /magiclinks: there you pay somebody else to place
    // posts, here you publish your own (WordPress now, satellite platforms later) and the
    // loop files the result as a donor link the same way. Always visible: the page explains
    // what is missing (a connection) instead of the feature looking absent.
    { href: "/publishing", label: t("publishTitle"), key: "publishing", icon: <Send size={14} />, group: "network" as const },
    // Visible always, unlike /aparser: the page itself explains what is missing (A-Parser
    // credentials) instead of the entry hiding and the feature looking absent.
    { href: "/serp-monitor", label: t("serpmonNavTitle"), key: "serpmon", icon: <Waves size={14} />, group: "monitoring" as const },
    // ─── wave-nov nav entries (CONTRACT.md §3), after /serp-monitor ──────────────────
    // Footprints and Local live in the SEO Tools hub now — the top nav stopped fitting at
    // 16 items; both are analysis tools, not daily destinations.
    // N8: client reports (white-label, PDF, scheduled mailing).
    { href: "/reports", label: t("repNavTitle"), key: "reports", icon: <FileText size={14} />, group: "clients" as const },
    // N9: incoming leads from the embeddable audit widget.
    { href: "/leads", label: t("leadNavTitle"), key: "leads", icon: <Inbox size={14} />, group: "clients" as const },
    { href: "/digest", label: t("digestNavTitle"), key: "digest", icon: <Newspaper size={14} />, group: "monitoring" as const },
    // Points inward at the user's own machine rather than at this instance's data or at
    // somebody else's site — hence last, and hidden until that machine exists.
    ...(hasAparser ? [{ href: "/aparser", label: t("aparserNavTitle"), key: "aparser", icon: <Server size={14} />, group: "recon" as const }] : []),
  ];
}

function isNavActive(item: NavItem, pathname: string | null): boolean {
  return item.exact ? pathname === "/" : !!pathname?.startsWith(item.href);
}

function navAccent(key: string): { color: string; bg: string } {
  if (key === "seo-tools") return { color: "var(--color-accent-purple)", bg: "rgba(191,90,242,0.12)" };
  if (key === "indexer") return { color: "var(--color-accent-blue)", bg: "color-mix(in srgb, var(--color-accent-blue) 12%, transparent)" };
  if (key === "digest") return { color: "var(--color-accent-green, #34c759)", bg: "rgba(52,199,89,0.12)" };
  if (key === "drops") return { color: "var(--color-accent-orange, #ff9f0a)", bg: "rgba(255,159,10,0.12)" };
  if (key === "serpmon") return { color: "var(--color-accent-teal, #30b0c7)", bg: "rgba(48,176,199,0.12)" };
  if (key === "magiclinks") return { color: "var(--color-accent-purple, #7c3aed)", bg: "rgba(124,58,237,0.12)" };
  return { color: "var(--color-accent-blue)", bg: "color-mix(in srgb, var(--color-accent-blue) 12%, transparent)" };
}

// ─── NavLinks component for top navigation ────────────────────────────────────
type NavEntry =
  | { kind: "item"; item: NavItem }
  | { kind: "group"; key: NavGroupKey; items: NavItem[] };

/** Folds the flat list into top-level entries; a group takes the slot of its first item. */
function buildNavEntries(items: NavItem[]): NavEntry[] {
  const out: NavEntry[] = [];
  const seen = new Map<NavGroupKey, NavItem[]>();
  for (const item of items) {
    if (!item.group) { out.push({ kind: "item", item }); continue; }
    const bucket = seen.get(item.group);
    if (bucket) { bucket.push(item); continue; }
    const fresh = [item];
    seen.set(item.group, fresh);
    out.push({ kind: "group", key: item.group, items: fresh });
  }
  return out;
}

function navButtonStyle(isActive: boolean, color: string, bg: string): React.CSSProperties {
  return {
    display: "flex", alignItems: "center", gap: "6px",
    padding: "6px 12px", borderRadius: "8px",
    fontSize: "13px", fontWeight: isActive ? 700 : 500,
    cursor: "pointer", border: "none",
    color: isActive ? color : "var(--color-text-secondary)",
    background: isActive ? bg : "transparent",
    transition: "all 0.15s",
    whiteSpace: "nowrap",
  };
}

function NavLinks() {
  const router = useRouter();
  const pathname = usePathname();
  const items = useNavItems();
  const { t } = useLanguage();
  const [openGroup, setOpenGroup] = useState<NavGroupKey | null>(null);
  const navRef = useRef<HTMLElement>(null);

  // Same render-time adjustment as NavBurger: a route change from anywhere closes the dropdown.
  const [menuPath, setMenuPath] = useState(pathname);
  if (pathname !== menuPath) {
    setMenuPath(pathname);
    if (openGroup) setOpenGroup(null);
  }

  // Outside click / Escape. A document listener rather than a full-screen backdrop, so a click
  // on a neighbouring group opens it straight away instead of first just closing this one.
  useEffect(() => {
    if (!openGroup) return;
    const onDown = (e: MouseEvent) => {
      if (navRef.current && !navRef.current.contains(e.target as Node)) setOpenGroup(null);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpenGroup(null); };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [openGroup]);

  const hoverOn = (active: boolean) => (e: React.MouseEvent<HTMLButtonElement>) => {
    if (!active) e.currentTarget.style.background = "var(--color-card-hover)";
  };
  const hoverOff = (active: boolean) => (e: React.MouseEvent<HTMLButtonElement>) => {
    if (!active) e.currentTarget.style.background = "transparent";
  };

  return (
    <nav className="nav-desktop" ref={navRef}>
      {buildNavEntries(items).map(entry => {
        if (entry.kind === "item") {
          const { item } = entry;
          const isActive = isNavActive(item, pathname);
          const { color, bg } = navAccent(item.key);
          return (
            <button
              key={item.href}
              onClick={() => router.push(item.href)}
              aria-current={isActive ? "page" : undefined}
              style={navButtonStyle(isActive, color, bg)}
              onMouseOver={hoverOn(isActive)}
              onMouseOut={hoverOff(isActive)}
            >
              {item.icon}
              {item.label}
            </button>
          );
        }

        const group = NAV_GROUPS[entry.key];
        const activeChild = entry.items.find(i => isNavActive(i, pathname));
        const isActive = !!activeChild;
        const { color, bg } = navAccent(activeChild?.key ?? "");
        const isOpen = openGroup === entry.key;
        return (
          <div key={entry.key} className="nav-group">
            <button
              aria-haspopup="menu"
              aria-expanded={isOpen}
              onClick={() => setOpenGroup(g => (g === entry.key ? null : entry.key))}
              style={navButtonStyle(isActive, color, bg)}
              onMouseOver={hoverOn(isActive)}
              onMouseOut={hoverOff(isActive)}
            >
              {activeChild ? activeChild.icon : group.icon}
              {t(group.labelKey as never)}
              <ChevronDown size={13} className="nav-chevron" data-open={isOpen} />
            </button>
            {isOpen && (
              <div className="nav-dropdown" role="menu">
                {entry.items.map(item => {
                  const childActive = isNavActive(item, pathname);
                  return (
                    <button
                      key={item.href}
                      role="menuitem"
                      className="nav-sheet-item"
                      data-active={childActive}
                      onClick={() => { setOpenGroup(null); router.push(item.href); }}
                    >
                      {item.icon}
                      {item.label}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
    </nav>
  );
}

// ─── Burger + sheet for narrow viewports ──────────────────────────────────────
/**
 * Both this and NavLinks are always in the DOM; `.nav-burger` / `.nav-desktop` in
 * globals.css decide which one is visible. Nothing here measures the viewport, so
 * the server and the first client render agree.
 */
function NavBurger() {
  const router = useRouter();
  const pathname = usePathname();
  const items = useNavItems();
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);

  // Without this the sheet stays open on top of the page the user just navigated to. Closing
  // inside the click handler alone is not enough: a route can also change from a link inside
  // the page, from the browser's back button, or from a redirect.
  //
  // Adjusted during render rather than in an effect. React re-runs the component immediately
  // with the new state and never commits the stale frame, so the sheet is gone in the same
  // paint as the new route; an effect would flash it for one frame and trips the
  // react-hooks/set-state-in-effect rule this repo lints with.
  const [sheetPath, setSheetPath] = useState(pathname);
  if (pathname !== sheetPath) {
    setSheetPath(pathname);
    if (open) setOpen(false);
  }

  return (
    <>
      <button
        className="nav-burger"
        aria-label={t("navMenu")}
        aria-expanded={open}
        onClick={() => setOpen(o => !o)}
      >
        <Menu size={18} />
      </button>

      {open && (
        <>
          <div style={{ position: "fixed", inset: 0, zIndex: 44 }} onClick={() => setOpen(false)} />
          <nav className="nav-sheet">
            {buildNavEntries(items).map(entry => {
              const renderItem = (item: NavItem) => (
                <button
                  key={item.href}
                  className="nav-sheet-item"
                  data-active={isNavActive(item, pathname)}
                  onClick={() => { setOpen(false); router.push(item.href); }}
                >
                  {item.icon}
                  {item.label}
                </button>
              );
              if (entry.kind === "item") return renderItem(entry.item);
              return (
                <div key={entry.key}>
                  <div className="nav-sheet-heading">{t(NAV_GROUPS[entry.key].labelKey as never)}</div>
                  {entry.items.map(renderItem)}
                </div>
              );
            })}
          </nav>
        </>
      )}
    </>
  );
}

// ─── Top bar ──────────────────────────────────────────────────────────────────
function TopBar() {
  const router = useRouter();
  const { data: session } = useSession();
  const { blur, setBlur } = usePrivacy();
  const { dark, setDark } = useTheme();
  const { layout, setLayout } = useLayout();
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  const [modal, setModal] = useState<"feedback" | "thanks" | null>(null);
  const user = session?.user;

  return (
    <header className="topbar" style={{
      position: "sticky", top: 0, zIndex: 40,
      display: "flex", alignItems: "center", justifyContent: "space-between",
      padding: "0 24px",
      height: "48px",
      background: "var(--color-bg)",
      borderBottom: "1px solid var(--color-border)",
    }}>
      {/* Logo */}
      <button onClick={() => router.push("/")} style={{
        display: "flex", alignItems: "center", gap: "8px", cursor: "pointer",
        background: "none", border: "none",
      }}>
        {/*
          Circle container with Apple blue ring — works on both dark and light navbars.
          White fill inside ensures the bar-chart icon (SVG default black) is always visible,
          even when <img> can't inherit currentColor.
        */}
        <div style={{
          width: 32, height: 32, borderRadius: "50%",
          border: "1.5px solid var(--color-accent-blue)",
          background: "#ffffff",
          display: "flex", alignItems: "center", justifyContent: "center",
          flexShrink: 0,
        }}>
          { }
          <img src="/logo.svg" alt="OpenGSC" height={18} style={{ display: "block" }} />
        </div>
      </button>

      {/* Primary nav tabs — the bar on desktop, the burger below 900px. Both render;
          globals.css picks one. */}
      <Suspense fallback={<div style={{ flex: 1 }} />}>
        <NavLinks />
      </Suspense>
      <Suspense fallback={null}>
        <NavBurger />
      </Suspense>

      {/* Avatar */}
      {user && (
        <div style={{ position: "relative" }}>
          <button onClick={() => setOpen(o => !o)} style={{
            width: "32px", height: "32px", borderRadius: "50%",
            overflow: "hidden", border: "2px solid transparent",
            cursor: "pointer", background: "none", padding: 0,
            transition: "border-color 0.15s",
          }}
            onMouseOver={e => e.currentTarget.style.borderColor = "var(--color-accent-purple)"}
            onMouseOut={e => { if (!open) e.currentTarget.style.borderColor = "transparent"; }}
          >
            {user.image ? (
               
              <img src={user.image} alt="avatar" width={32} height={32} style={{ display: "block" }} />
            ) : (
              <div style={{
                width: "100%", height: "100%",
                background: "var(--color-accent-purple)",
                display: "flex", alignItems: "center", justifyContent: "center",
                fontSize: "13px", fontWeight: 700, color: "var(--color-text-primary)",
              }}>
                {user.name?.[0]?.toUpperCase() ?? "?"}
              </div>
            )}
          </button>

          {open && (
            <>
              <div style={{ position: "fixed", inset: 0, zIndex: 49 }} onClick={() => setOpen(false)} />
              <div style={{
                position: "absolute", top: "calc(100% + 8px)", right: 0,
                width: "240px",
                background: "var(--color-card)", border: "1px solid var(--color-border)",
                borderRadius: "12px", overflow: "hidden",
                boxShadow: "0 8px 32px rgba(0,0,0,0.6)",
                zIndex: 50,
              }}>
                {/* User info */}
                <div style={{ padding: "14px 16px 12px", borderBottom: "1px solid var(--color-border)" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                    {user.image ? (
                       
                      <img src={user.image} alt="avatar" width={36} height={36} style={{ borderRadius: "50%" }} />
                    ) : (
                      <div style={{ width: "36px", height: "36px", borderRadius: "50%", background: "var(--color-accent-purple)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: "14px", fontWeight: 700, color: "#fff" }}>
                        {user.name?.[0]?.toUpperCase() ?? "?"}
                      </div>
                    )}
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: "14px", fontWeight: 700, color: "var(--color-text-primary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {user.name ?? "Account"}
                      </div>
                      <div style={{ fontSize: "12px", color: "var(--color-text-secondary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {user.email}
                      </div>
                    </div>
                  </div>
                </div>

                <div style={{ padding: "6px 0" }}>
                  <MenuItem icon="⚙️" label={t("navSettings")} onClick={() => { setOpen(false); router.push("/settings"); }} />
                </div>

                <div style={{ height: "1px", background: "var(--color-border)" }} />

                <div style={{ padding: "6px 0" }}>
                  {/* Privacy Blur — controlled via global context */}
                  <button
                    onClick={() => setBlur(!blur)}
                    className={blur ? "menu-item menu-item-active" : "menu-item"}
                    style={{
                      display: "flex", alignItems: "center", gap: "10px",
                      padding: "9px 16px", fontSize: "13px",
                      color: blur ? "var(--color-accent-green)" : "var(--color-text-secondary)",
                      width: "100%",
                      background: blur ? "rgba(var(--color-accent-green-rgb, 29,131,72), 0.08)" : "transparent",
                      border: "none", cursor: "pointer",
                    }}
                  >
                    <span style={{ fontSize: "14px", width: "18px", textAlign: "center" }}>📷</span>
                    <span style={{ flex: 1, textAlign: "left" }}>{t("privacyBlur")}</span>
                    <span style={{ fontSize: "11px", fontWeight: 700, color: blur ? "var(--color-accent-green)" : "var(--color-text-secondary)" }}>
                      {blur ? "ON" : "OFF"}
                    </span>
                  </button>
                  {/* Dark Mode — controlled via ThemeContext */}
                  <button
                    onClick={() => setDark(!dark)}
                    className={dark ? "menu-item menu-item-active" : "menu-item"}
                    style={{
                      display: "flex", alignItems: "center", gap: "10px",
                      padding: "9px 16px", fontSize: "13px",
                      color: dark ? "var(--color-accent-green)" : "var(--color-text-secondary)",
                      width: "100%",
                      background: dark ? "rgba(var(--color-accent-green-rgb, 29,131,72), 0.08)" : "transparent",
                      border: "none", cursor: "pointer",
                    }}
                  >
                    <span style={{ fontSize: "14px", width: "18px", textAlign: "center" }}>🌙</span>
                    <span style={{ flex: 1, textAlign: "left" }}>{t("darkMode")}</span>
                    <span style={{ fontSize: "11px", fontWeight: 700, color: dark ? "var(--color-accent-green)" : "var(--color-text-secondary)" }}>
                      {dark ? "ON" : "OFF"}
                    </span>
                  </button>
                  {/* Layout — controlled via LayoutContext */}
                  <button
                    onClick={() => setLayout(layout === "wide" ? "default" : "wide")}
                    className={layout === "default" ? "menu-item menu-item-active" : "menu-item"}
                    style={{
                      display: "flex", alignItems: "center", gap: "10px",
                      padding: "9px 16px", fontSize: "13px",
                      color: layout === "default" ? "var(--color-accent-green)" : "var(--color-text-secondary)",
                      width: "100%",
                      background: layout === "default" ? "rgba(var(--color-accent-green-rgb, 29,131,72), 0.08)" : "transparent",
                      border: "none", cursor: "pointer",
                    }}
                  >
                    <span style={{ fontSize: "14px", width: "18px", textAlign: "center" }}>⇥</span>
                    <span style={{ flex: 1, textAlign: "left" }}>{t("layout")}</span>
                    <span style={{ fontSize: "11px", fontWeight: 700, color: layout === "default" ? "var(--color-accent-green)" : "var(--color-text-secondary)" }}>
                      {layout === "wide" ? t("layoutWide") : t("layoutDefault")}
                    </span>
                  </button>
                </div>

                <div style={{ height: "1px", background: "var(--color-border)" }} />

                <div style={{ padding: "6px 0" }}>
                  <MenuItem icon="♡" label={t("giveFeedback")} onClick={() => { setOpen(false); setModal("feedback"); }} />
                  <MenuItem icon="🙏" label={t("supportDeveloper")} onClick={() => { setOpen(false); setModal("thanks"); }} />
                </div>

                <div style={{ height: "1px", background: "var(--color-border)" }} />

                <div style={{ padding: "6px 0" }}>
                  <button onClick={() => signOut({ callbackUrl: "/login" })} style={{
                    display: "flex", alignItems: "center", gap: "10px",
                    padding: "9px 16px", fontSize: "13px", color: "#f87171",
                    width: "100%", background: "transparent", border: "none", cursor: "pointer",
                    transition: "background 0.15s",
                  }}
                    onMouseOver={e => e.currentTarget.style.background = "rgba(239,68,68,0.08)"}
                    onMouseOut={e => e.currentTarget.style.background = "transparent"}
                  >
                    <LogOut size={14} />
                    {t("signOut")}
                  </button>
                </div>

                <div style={{ height: "1px", background: "var(--color-border)" }} />
                <VersionInfo />
              </div>
            </>
          )}
        </div>
      )}

      {/* Feedback / Help modal */}
      {modal && <FeedbackModal mode={modal} onClose={() => setModal(null)} />}
    </header>
  );
}

// ─── Shell ────────────────────────────────────────────────────────────────────
// Paths rendered without the app shell (no TopBar): auth pages, public share links, and the
// wave-nov public surfaces — the embeddable audit widget (N9) opens inside somebody else's
// iframe, and the client report link (N8, /share/report/<token>) opens for a customer. Both
// must render with zero app chrome. /share/report/ is already covered by the "/share" prefix;
// "/embed" is new.
const AUTH_PATHS = ["/login", "/share", "/join", "/connect", "/embed"];

function Shell({ children }: { children: React.ReactNode }) {
  // Shell no longer reads the layout context: page width is applied through CSS custom properties
  // set on :root by LayoutProvider, not by re-rendering here. TopBar still subscribes to show the
  // toggle's current state in the menu.
  return (
    <div style={{ display: "flex", flexDirection: "column", minHeight: "100vh" }}>
      <TopBar />
      <PasswordChangeGate />
      <UpdateBanner />
      <SchemaBanner />
      <main style={{
        flex: 1,
        overflow: "auto",
      }}>
        {/*
          No maxWidth/margin/padding here anymore. The Layout toggle now drives page width via CSS
          custom properties (--page-max-width / --page-padding) on :root, read by .main-content and
          the seo-tools/indexer layout wrappers. Centering pages here would have double-constrained
          those containers; letting them own their geometry means one toggle reaches every page.
        */}
        {children}
      </main>
      {/* The chat assistant's button — on every page of the shell, for anyone who may use it. */}
      <AssistantDock />
    </div>
  );
}

export default function DashboardShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const isAuthPage = AUTH_PATHS.some(p => pathname === p || pathname.startsWith(p + "/"));

  if (isAuthPage) return <>{children}</>;

  return <Shell>{children}</Shell>;
}
