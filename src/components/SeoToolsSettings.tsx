"use client";

// Building blocks of Settings → "AI models", "SERP & scraping", "SEO metrics" and "Provider log".
//
// Each integration is configured in exactly ONE tab: the key and the choice of what to use it
// for sit next to each other. They used to be split ("API Keys" held every key, "SEO Tools" held
// the model and provider pickers), which meant you could not tell what was connected and active
// without visiting both. All values are localStorage-only, mirrored to the server by SeoKeysSync.

import { useEffect, useState } from "react";
import { RefreshCw, CheckCircle, Eye, X, Sparkles } from "lucide-react";
import { useLanguage } from "@/lib/i18n/LanguageProvider";
import { getConfiguredProviders, AI_PROVIDER_NAMES } from "@/lib/seo/keys";
import { rankModels, type ModelOpt } from "@/lib/seo/models";
import { AI_TASKS, pathsForTask } from "@/lib/seo/aiTasks";
import { RANK_PROVIDER_LIST } from "@/lib/seo/rankProviders";

interface KeyCardProvider {
  id: string; storageKey: string; name: string; roleKey: string; placeholder: string;
  hintKey: string; instrKey: string; docsUrl: string; color: string; logo: string;
}

/**
 * Where the "Get key" button on the Ahrefs/Semrush cards points.
 *
 * This is a referral link. It is disclosed in the README rather than hidden, it is the only one
 * in the project, and it changes nothing about how the code works: the official API hosts stay
 * the defaults, the base-URL field accepts any gateway, and the whole metrics module remains
 * usable with no key at all through CSV import.
 */
export const METRICS_GATEWAY_URL =
  "https://my.groupbuyseo.org/register?affiliate_key=8ino4XJTwJ7EJooF67JUOt2tmbcFk1";

/** 369 Links Market Telegram bot — where 369Team tokens are bought and the API key is issued.
 *  Also a referral link (the owner's), disclosed like METRICS_GATEWAY_URL above. */
export const MAGIC369_BOT_URL = "https://t.me/marketplace369_bot?start=ref_58bsvidx";

/** FieldLink sign-up/cabinet: balance top-ups and API tokens (Workspace → API tokens). The
 *  owner's referral link (20% of referred top-ups, credited to the owner's FieldLink balance) —
 *  disclosed like METRICS_GATEWAY_URL above. Binds only users who register through it. */
export const FIELDLINK_CABINET_URL = "https://seoboost-root.info/r/flt_oW6P5bnPM5JTkU44PxbVxFWBUF4e8MBRFDy0kG17t5Y";

export const SEO_PROVIDERS: KeyCardProvider[] = [
  { id: "serper", storageKey: "seoKey_serper", name: "Serper.dev", roleKey: "seoRoleSerp", placeholder: "Serper API key", hintKey: "seoSetHintSerper", instrKey: "seoSetInstrSerper", docsUrl: "https://serper.dev", color: "#10A37F", logo: "S" },
  { id: "dataforseo", storageKey: "seoKey_dataforseo", name: "DataForSEO", roleKey: "seoRoleDfs", placeholder: "login:password или Base64-токен", hintKey: "seoSetHintDfs", instrKey: "seoSetInstrDfs", docsUrl: "https://app.dataforseo.com/api-access", color: "#2997ff", logo: "D" },
  { id: "scrapingrobot", storageKey: "seoKey_scrapingrobot", name: "ScrapingRobot", roleKey: "seoRoleSr", placeholder: "ScrapingRobot API token", hintKey: "seoSetHintSr", instrKey: "seoSetInstrSr", docsUrl: "https://scrapingrobot.com", color: "#8B5CF6", logo: "R" },
  { id: "goanyapi", storageKey: "seoKey_goanyapi", name: "GoAnyAPI", roleKey: "seoRoleGoAny", placeholder: "GoAnyAPI key", hintKey: "seoSetHintGoAny", instrKey: "seoSetInstrGoAny", docsUrl: "https://goanyapi.com/docs", color: "#F59E0B", logo: "G" },
  { id: "jsonseo", storageKey: "seoKey_jsonseo", name: "jsonseo", roleKey: "seoRoleJsonseo", placeholder: "jsonseo API key", hintKey: "seoSetHintJsonseo", instrKey: "seoSetInstrJsonseo", docsUrl: "https://jsonseo.ru/docs", color: "#0EA5E9", logo: "J" },
  { id: "firecrawl", storageKey: "seoKey_firecrawl", name: "Firecrawl", roleKey: "seoRoleFc", placeholder: "fc-...", hintKey: "seoSetHintFc", instrKey: "seoSetInstrFc", docsUrl: "https://www.firecrawl.dev/app/api-keys", color: "#ff9f0a", logo: "F" },
];

/**
 * Ahrefs, Semrush, Majestic and Keys.so are deliberately NOT in SEO_PROVIDERS above (DataForSEO is
 * in both lists on purpose: one credential that SERP, keyword demand and backlinks all read).
 *
 * They are configured on their own settings screen together with the access mode, host and
 * spending cap, because those four things are one decision. Listing the key card here as well
 * would put half of that decision in a second place — which is exactly the confusion this split
 * was made to remove. The card definitions live here only so both screens share one component.
 */
export const METRICS_PROVIDER_CARDS: KeyCardProvider[] = [
  { id: "ahrefs", storageKey: "seoKey_ahrefs", name: "Ahrefs", roleKey: "seoRoleAhrefs", placeholder: "Ahrefs API v3 key", hintKey: "seoSetHintAhrefs", instrKey: "seoSetInstrAhrefs", docsUrl: "https://docs.ahrefs.com/", color: "#f76d01", logo: "A" },
  { id: "semrush", storageKey: "seoKey_semrush", name: "Semrush", roleKey: "seoRoleSemrush", placeholder: "Semrush API key", hintKey: "seoSetHintSemrush", instrKey: "seoSetInstrSemrush", docsUrl: "https://developer.semrush.com/api/", color: "#ff642d", logo: "S" },
  { id: "majestic", storageKey: "seoKey_majestic", name: "Majestic", roleKey: "seoRoleMajestic", placeholder: "Majestic API key", hintKey: "seoSetHintMajestic", instrKey: "seoSetInstrMajestic", docsUrl: "https://developer-support.majestic.com/api/", color: "#00A4E4", logo: "M" },
  { id: "keysso", storageKey: "seoKey_keysso", name: "Keys.so", roleKey: "seoRoleKeysso", placeholder: "Keys.so API token / gbs_sk_live_…", hintKey: "seoSetHintKeysso", instrKey: "seoSetInstrKeysso", docsUrl: "https://apidoc.keys.so/", color: "#7C3AED", logo: "K" },
  // The same `seoKey_dataforseo` cell as the SERP card above — one credential, one place it is
  // stored, so the backlink provider and SERP/keyword demand can never disagree about it.
  { id: "dataforseo", storageKey: "seoKey_dataforseo", name: "DataForSEO", roleKey: "seoRoleDfs", placeholder: "login:password / Base64", hintKey: "seoSetHintDfs", instrKey: "seoSetInstrDfs", docsUrl: "https://app.dataforseo.com/api-access", color: "#2997ff", logo: "D" },
  // Crawlgraph's own cell — a backlinks-only credential, unlike DataForSEO's shared one.
  { id: "crawlgraph", storageKey: "seoKey_crawlgraph", name: "Crawlgraph", roleKey: "seoRoleCrawlgraph", placeholder: "cg_live_…", hintKey: "seoSetHintCrawlgraph", instrKey: "seoSetInstrCrawlgraph", docsUrl: "https://crawlgraph.com/docs/api", color: "#14B8A6", logo: "C" },
];

// AEO citation-check engines that aren't already covered by the main AI provider keys
// (ChatGPT/Claude checks reuse aiKey_openai / aiKey_anthropic from Settings → API providers).
export const AEO_PROVIDERS: KeyCardProvider[] = [
  { id: "perplexity", storageKey: "seoKey_perplexity", name: "Perplexity", roleKey: "seoRolePerplexity", placeholder: "pplx-...", hintKey: "seoSetHintPerplexity", instrKey: "seoSetInstrPerplexity", docsUrl: "https://docs.perplexity.ai", color: "#20808D", logo: "P" },
  { id: "xai", storageKey: "seoKey_xai", name: "xAI (Grok)", roleKey: "seoRoleXai", placeholder: "xai-...", hintKey: "seoSetHintXai", instrKey: "seoSetInstrXai", docsUrl: "https://console.x.ai", color: "#000000", logo: "G" },
];

export function SeoKeyCard({ provider, hideDocsLink = false }: { provider: KeyCardProvider; hideDocsLink?: boolean }) {
  const { t } = useLanguage();
  const [key, setKey] = useState("");
  const [visible, setVisible] = useState(false);
  const [saved, setSaved] = useState(false);
  const isConfigured = key.trim().length > 4;

  useEffect(() => { setKey(localStorage.getItem(provider.storageKey) || ""); }, [provider.storageKey]);

  const save = () => {
    localStorage.setItem(provider.storageKey, key.trim());
    if (key.trim() && (provider.id === "serper" || provider.id === "dataforseo" || provider.id === "scrapingrobot" || provider.id === "goanyapi" || provider.id === "jsonseo")) {
      if (!localStorage.getItem("seoSerpProvider")) localStorage.setItem("seoSerpProvider", provider.id);
    }
    setSaved(true); setTimeout(() => setSaved(false), 2000);
  };
  const clear = () => { setKey(""); localStorage.removeItem(provider.storageKey); };

  return (
    <div style={{ padding: "16px", borderRadius: "10px", border: `1px solid ${isConfigured ? `${provider.color}40` : "var(--color-border)"}`, background: isConfigured ? `${provider.color}08` : "rgba(255,255,255,0.02)" }}>
      <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "12px" }}>
        <div style={{ width: "30px", height: "30px", borderRadius: "8px", background: `${provider.color}20`, border: `1px solid ${provider.color}40`, display: "flex", alignItems: "center", justifyContent: "center", fontSize: "13px", fontWeight: 700, color: provider.color, flexShrink: 0 }}>{provider.logo}</div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: "13px", fontWeight: 700, color: "var(--color-text-primary)" }}>{provider.name}</div>
          <div style={{ fontSize: "11px", color: "var(--color-text-secondary)" }}>{t(provider.roleKey as never)}</div>
        </div>
        {isConfigured
          ? <span style={{ display: "flex", alignItems: "center", gap: "4px", fontSize: "11px", color: "#10B981", fontWeight: 600 }}><CheckCircle size={12} color="#10B981" /> Connected</span>
          : <span style={{ fontSize: "11px", color: "var(--color-text-secondary)" }}>Not set</span>}
      </div>

      <div style={{ display: "flex", gap: "8px", marginBottom: "8px" }}>
        <div style={{ flex: 1, position: "relative" }}>
          <input type={visible ? "text" : "password"} placeholder={provider.placeholder} value={key} onChange={e => setKey(e.target.value)} onKeyDown={e => e.key === "Enter" && save()}
            style={{ width: "100%", padding: "8px 36px 8px 12px", borderRadius: "8px", border: "1px solid var(--color-border)", background: "var(--color-card)", color: "var(--color-text-primary)", fontSize: "12px", outline: "none", boxSizing: "border-box", fontFamily: "monospace" }} />
          <button onClick={() => setVisible(v => !v)} style={{ position: "absolute", right: "8px", top: "50%", transform: "translateY(-50%)", background: "none", border: "none", cursor: "pointer", color: "var(--color-text-secondary)", padding: 0, display: "flex" }}>
            <Eye size={14} style={{ opacity: visible ? 1 : 0.5 }} />
          </button>
        </div>
        {isConfigured && <button onClick={clear} style={{ padding: "8px 10px", borderRadius: "8px", border: "1px solid rgba(239,68,68,0.25)", background: "rgba(239,68,68,0.08)", color: "#f87171", fontSize: "12px", cursor: "pointer", display: "flex", alignItems: "center" }}><X size={13} /></button>}
        <button onClick={save} disabled={!key.trim()} style={{ padding: "8px 14px", borderRadius: "8px", border: "none", background: saved ? "rgba(16,185,129,0.2)" : key.trim() ? `${provider.color}25` : "rgba(255,255,255,0.06)", color: saved ? "#10B981" : key.trim() ? provider.color : "var(--color-text-secondary)", fontSize: "12px", fontWeight: 600, cursor: key.trim() ? "pointer" : "not-allowed", display: "flex", alignItems: "center", gap: "4px" }}>
          {saved ? <><CheckCircle size={12} /> Saved</> : "Save"}
        </button>
      </div>

      <div style={{ fontSize: "11px", color: "var(--color-text-secondary)", lineHeight: 1.5, marginBottom: "6px" }}>{t(provider.hintKey as never)}</div>
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: "10px" }}>
        <span style={{ fontSize: "11px", color: "var(--color-text-tertiary)", lineHeight: 1.5, flex: 1 }}>📍 {t(provider.instrKey as never)}</span>
        {/* The Metrics screen renders its own, mode-aware link, so it suppresses this one
            rather than showing two destinations for the same thing. */}
        {!hideDocsLink && (
          <a href={provider.docsUrl} target="_blank" rel="noreferrer" style={{ fontSize: "11px", color: "var(--color-accent-blue)", display: "flex", alignItems: "center", gap: "3px", textDecoration: "none", flexShrink: 0, whiteSpace: "nowrap" }}>Get key ↗</a>
        )}
      </div>
    </div>
  );
}

/**
 * A-Parser — the one provider that is a machine, not an account.
 *
 * It gets its own card instead of a row in SEO_PROVIDERS because a key card is built around the
 * assumption that a provider is one secret: type it, and the app knows how to reach the vendor.
 * Here the app knows nothing until the user says where the instance lives, and "wrong host" and
 * "wrong password" are different problems that a single masked field cannot tell apart.
 *
 * The check button is therefore not a nicety. `ping` proves reachability and `info` proves the
 * build has the parsers a feature needs — 138 parsers is what a stock install ships with, not a
 * promise — and without the second half a user configures everything correctly and then watches
 * a feature fail for a reason nothing on screen mentions. The parser list is cached so the rest
 * of the UI can gate on what is installed rather than on what is documented.
 */
function AparserCard() {
  const { t } = useLanguage();
  const [baseUrl, setBaseUrl] = useState("");
  const [password, setPassword] = useState("");
  const [configPreset, setConfigPreset] = useState("");
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    setBaseUrl(localStorage.getItem("seoBaseUrl_aparser") || "");
    setPassword(localStorage.getItem("seoKey_aparser") || "");
    setConfigPreset(localStorage.getItem("seoAparserConfig") || "");
  }, []);

  const persist = () => {
    const url = baseUrl.trim(), pw = password.trim(), cfg = configPreset.trim();
    if (url) localStorage.setItem("seoBaseUrl_aparser", url); else localStorage.removeItem("seoBaseUrl_aparser");
    if (pw) localStorage.setItem("seoKey_aparser", pw); else localStorage.removeItem("seoKey_aparser");
    if (cfg) localStorage.setItem("seoAparserConfig", cfg); else localStorage.removeItem("seoAparserConfig");
  };

  async function check() {
    setBusy(true); setStatus(null);
    try {
      const res = await fetch("/api/aparser", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ op: "ping", baseUrl: baseUrl.trim(), password: password.trim(), configPreset: configPreset.trim() }),
      });
      const d = await res.json();
      if (!res.ok) {
        const text = d?.error === "aparser_config_preset_missing"
          ? t("aparserConfigPresetMissing").replace("{name}", String(d?.configPreset ?? ""))
          : String(d?.error || res.status);
        setStatus({ ok: false, text }); setBusy(false); return;
      }
      persist();
      const parsers: string[] = Array.isArray(d?.info?.availableParsers) ? d.info.availableParsers : [];
      // Cached so every other surface can ask "is this parser installed" without a round trip,
      // and so a feature is never offered for a parser this build does not have.
      if (parsers.length) localStorage.setItem("seoAparserParsers", JSON.stringify(parsers));
      const v = d?.info?.version ? `v${d.info.version}` : "";
      setStatus({ ok: true, text: `${t("aparserTestOk")} · ${d?.host || ""} ${v} · ${parsers.length} ${t("aparserParsersWord")}`.trim() });
    } catch (e) {
      setStatus({ ok: false, text: String((e as Error)?.message ?? e) });
    }
    setBusy(false);
  }

  const configured = !!baseUrl.trim() && !!password.trim();
  const inp: React.CSSProperties = { width: "100%", padding: "8px 12px", borderRadius: "8px", border: "1px solid var(--color-border)", background: "var(--color-card)", color: "var(--color-text-primary)", fontSize: "12px", outline: "none", boxSizing: "border-box", fontFamily: "monospace" };

  return (
    <div style={{ padding: "16px", borderRadius: "10px", border: `1px solid ${configured ? "#e8452c40" : "var(--color-border)"}`, background: configured ? "#e8452c08" : "rgba(255,255,255,0.02)" }}>
      <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "12px" }}>
        <div style={{ width: "30px", height: "30px", borderRadius: "8px", background: "#e8452c20", border: "1px solid #e8452c40", display: "flex", alignItems: "center", justifyContent: "center", fontSize: "13px", fontWeight: 700, color: "#e8452c", flexShrink: 0 }}>A</div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: "13px", fontWeight: 700, color: "var(--color-text-primary)" }}>A-Parser</div>
          <div style={{ fontSize: "11px", color: "var(--color-text-secondary)" }}>{t("aparserConnRole")}</div>
        </div>
        <span style={{ fontSize: "11px", fontWeight: 600, color: configured ? "#10B981" : "var(--color-text-secondary)" }}>
          {configured ? t("aparserNoCost") : "Not set"}
        </span>
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: "8px", marginBottom: "8px" }}>
        <input style={inp} placeholder={t("aparserUrlPh")} value={baseUrl} onChange={e => setBaseUrl(e.target.value)} />
        <div style={{ position: "relative" }}>
          <input style={{ ...inp, paddingRight: "36px" }} type={visible ? "text" : "password"} placeholder={t("aparserPassPh")} value={password} onChange={e => setPassword(e.target.value)} onKeyDown={e => e.key === "Enter" && check()} />
          <button onClick={() => setVisible(v => !v)} style={{ position: "absolute", right: "8px", top: "50%", transform: "translateY(-50%)", background: "none", border: "none", cursor: "pointer", color: "var(--color-text-secondary)", padding: 0, display: "flex" }}>
            <Eye size={14} style={{ opacity: visible ? 1 : 0.5 }} />
          </button>
        </div>
        <input style={inp} placeholder={t("aparserPresetPh")} value={configPreset} onChange={e => setConfigPreset(e.target.value)} />
        <div style={{ display: "flex", gap: "8px" }}>
          <button onClick={check} disabled={busy || !baseUrl.trim() || !password.trim()}
            style={{ padding: "8px 14px", borderRadius: "8px", border: "none", background: busy ? "rgba(255,255,255,0.06)" : "#e8452c25", color: busy ? "var(--color-text-secondary)" : "#e8452c", fontSize: "12px", fontWeight: 600, cursor: busy ? "wait" : "pointer", display: "flex", alignItems: "center", gap: "5px" }}>
            <RefreshCw size={12} style={{ animation: busy ? "spin 1s linear infinite" : undefined }} /> {busy ? t("aparserChecking") : t("aparserTest")}
          </button>
          <a href="/aparser" style={{ padding: "8px 14px", borderRadius: "8px", border: "1px solid var(--color-border)", color: "var(--color-text-secondary)", fontSize: "12px", fontWeight: 600, textDecoration: "none", display: "flex", alignItems: "center" }}>{t("aparserOpenConsole")}</a>
        </div>
      </div>

      {status && (
        <div style={{ fontSize: "11px", fontFamily: "monospace", color: status.ok ? "#10B981" : "#f87171", marginBottom: "6px", wordBreak: "break-all" }}>
          {status.ok ? "✓ " : "✕ "}{status.text}
        </div>
      )}

      <div style={{ fontSize: "11px", color: "var(--color-text-secondary)", lineHeight: 1.5, marginBottom: "6px" }}>{t("aparserConnHint")}</div>
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: "10px" }}>
        <span style={{ fontSize: "11px", color: "var(--color-text-tertiary)", lineHeight: 1.5, flex: 1 }}>📍 {t("aparserConnInstr")}</span>
        <a href="https://a-parser.com/docs/api" target="_blank" rel="noreferrer" style={{ fontSize: "11px", color: "var(--color-accent-blue)", textDecoration: "none", flexShrink: 0, whiteSpace: "nowrap" }}>API docs ↗</a>
      </div>
    </div>
  );
}

// Crawl4AI — self-hosted Playwright crawler in a container on this same machine. Unlike every
// card above there is nothing to type: the server reads CRAWL4AI_URL / CRAWL4AI_TOKEN from its
// own .env, and the card only surfaces what the server itself can reach. When configured, the
// SEO Tools scraping chain prefers it over paid Firecrawl: direct fetch -> Crawl4AI -> Firecrawl.
export function Crawl4aiCard() {
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [configured, setConfigured] = useState<boolean | null>(null);

  const check = async () => {
    setBusy(true);
    try {
      const res = await fetch("/api/seo/crawl4ai");
      const d = await res.json();
      if (!res.ok) {
        setConfigured(false);
        setStatus({ ok: false, text: String(d?.error || res.status) });
      } else if (!d.configured) {
        setConfigured(false);
        setStatus({ ok: false, text: "CRAWL4AI_URL is not set in the server .env" });
      } else {
        setConfigured(true);
        setStatus(d.healthy
          ? { ok: true, text: `Service healthy${d.version ? ` · v${d.version}` : ""} · self-hosted, no per-request cost` }
          : { ok: false, text: String(d.error || "unreachable") });
      }
    } catch (e) {
      setStatus({ ok: false, text: String((e as Error)?.message ?? e) });
    }
    setBusy(false);
  };

  useEffect(() => { check(); }, []);

  return (
    <div style={{ padding: "16px", borderRadius: "10px", border: `1px solid ${configured ? "#14b8a640" : "var(--color-border)"}`, background: configured ? "#14b8a608" : "rgba(255,255,255,0.02)" }}>
      <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "12px" }}>
        <div style={{ width: "30px", height: "30px", borderRadius: "8px", background: "#14b8a620", border: "1px solid #14b8a640", display: "flex", alignItems: "center", justifyContent: "center", fontSize: "13px", fontWeight: 700, color: "#14b8a6", flexShrink: 0 }}>C</div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: "13px", fontWeight: 700, color: "var(--color-text-primary)" }}>Crawl4AI</div>
          <div style={{ fontSize: "11px", color: "var(--color-text-secondary)" }}>Self-hosted crawler on your own machine</div>
        </div>
        <span style={{ fontSize: "11px", fontWeight: 600, color: configured ? "#10B981" : "var(--color-text-secondary)" }}>
          {configured ? "Self-hosted · no per-request cost" : "Not configured"}
        </span>
      </div>

      <div style={{ display: "flex", gap: "8px", marginBottom: "8px" }}>
        <button onClick={check} disabled={busy}
          style={{ padding: "8px 14px", borderRadius: "8px", border: "none", background: busy ? "rgba(255,255,255,0.06)" : "#14b8a625", color: busy ? "var(--color-text-secondary)" : "#14b8a6", fontSize: "12px", fontWeight: 600, cursor: busy ? "wait" : "pointer", display: "flex", alignItems: "center", gap: "5px" }}>
          <RefreshCw size={12} style={{ animation: busy ? "spin 1s linear infinite" : undefined }} /> {busy ? "Checking" : "Check connection"}
        </button>
      </div>

      {status && (
        <div style={{ fontSize: "11px", fontFamily: "monospace", color: status.ok ? "#10B981" : "#f87171", marginBottom: "6px", wordBreak: "break-all" }}>
          {status.ok ? "✓ " : "✕ "}{status.text}
        </div>
      )}

      <div style={{ fontSize: "11px", color: "var(--color-text-secondary)", lineHeight: 1.5, marginBottom: "6px" }}>
        Runs Crawl4AI (unclecode/crawl4ai) in Docker on this server: full browser rendering for JS-heavy and anti-bot pages, returns clean Markdown. Scraping priority when configured: direct fetch → Crawl4AI → Firecrawl (paid). Configure with CRAWL4AI_URL and CRAWL4AI_TOKEN in the server .env.
      </div>
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: "10px" }}>
        <span style={{ fontSize: "11px", color: "var(--color-text-tertiary)", lineHeight: 1.5, flex: 1 }}>📍 Same-host deployment — the app port stays loopback-only, so the container is reachable from the server alone.</span>
        <a href="https://docs.crawl4ai.com/core/self-hosting/" target="_blank" rel="noreferrer" style={{ fontSize: "11px", color: "var(--color-accent-blue)", textDecoration: "none", flexShrink: 0, whiteSpace: "nowrap" }}>API docs ↗</a>
      </div>
    </div>
  );
}

/**
 * Magic links — the two link-purchase providers (FieldLink, 369Team).
 *
 * One card, two tokens, same lifecycle as the A-Parser one: the test button checks what was
 * TYPED against the live provider before anything is persisted, and the stored values live in
 * the ordinary settings mirror (`seoKey_fieldlink` / `seoKey_magic369`), so server routes
 * resolve them through the same fallback chain as every other credential.
 */
export function MagicLinksCard() {
  const { t } = useLanguage();
  const [flToken, setFlToken] = useState("");
  const [mToken, setMToken] = useState("");
  const [flVisible, setFlVisible] = useState(false);
  const [mVisible, setMVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    setFlToken(localStorage.getItem("seoKey_fieldlink") || "");
    setMToken(localStorage.getItem("seoKey_magic369") || "");
  }, []);

  const persist = (fl: string, m: string) => {
    if (fl) localStorage.setItem("seoKey_fieldlink", fl); else localStorage.removeItem("seoKey_fieldlink");
    if (m) localStorage.setItem("seoKey_magic369", m); else localStorage.removeItem("seoKey_magic369");
  };

  async function check() {
    setBusy(true); setStatus(null);
    try {
      const res = await fetch("/api/magiclinks/status", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fieldlinkToken: flToken.trim(), magic369Token: mToken.trim() }),
      });
      const d = await res.json();
      if (!res.ok) { setStatus({ ok: false, text: String(d?.error || res.status) }); setBusy(false); return; }
      // Each token is saved only if IT passed (an emptied field clears its stored value) — one
      // provider's typo must neither be persisted nor block saving the other's good token.
      const keepFl = flToken.trim() ? (d?.fieldlink?.ok ? flToken.trim() : localStorage.getItem("seoKey_fieldlink") || "") : "";
      const keepM = mToken.trim() ? (d?.magic369?.ok ? mToken.trim() : localStorage.getItem("seoKey_magic369") || "") : "";
      persist(keepFl, keepM);
      const money = (minor: number | null) => (minor == null ? "—" : `${(minor / 100).toFixed(2)}`);
      const parts: string[] = [];
      if (d?.fieldlink?.tested) parts.push(`FieldLink: ${d.fieldlink.ok ? `✓ ${money(d.fieldlink.balanceMinor)}` : `✕ ${d.fieldlink.message ?? ""}`}`);
      if (d?.magic369?.tested) parts.push(`369 Links Market: ${d.magic369.ok ? `✓ $${money(d.magic369.balanceMinor)}` : `✕ ${d.magic369.message ?? ""}`}`);
      setStatus({ ok: parts.every(p => p.includes("✓")), text: parts.join(" · ") || t("mlNothingToTest") });
    } catch (e) {
      setStatus({ ok: false, text: String((e as Error)?.message ?? e) });
    }
    setBusy(false);
  }

  const configured = !!flToken.trim() || !!mToken.trim();
  const inp: React.CSSProperties = { width: "100%", padding: "8px 12px", borderRadius: "8px", border: "1px solid var(--color-border)", background: "var(--color-card)", color: "var(--color-text-primary)", fontSize: "12px", outline: "none", boxSizing: "border-box", fontFamily: "monospace" };

  return (
    <div style={{ padding: "16px", borderRadius: "10px", border: `1px solid ${configured ? "rgba(124,58,237,0.35)" : "var(--color-border)"}`, background: configured ? "rgba(124,58,237,0.05)" : "rgba(255,255,255,0.02)" }}>
      <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "12px" }}>
        <div style={{ width: "30px", height: "30px", borderRadius: "8px", background: "rgba(124,58,237,0.14)", border: "1px solid rgba(124,58,237,0.3)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: "13px", fontWeight: 700, color: "#7C3AED", flexShrink: 0 }}>⬡</div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: "13px", fontWeight: 700, color: "var(--color-text-primary)" }}>{t("mlCardTitle")}</div>
          <div style={{ fontSize: "11px", color: "var(--color-text-secondary)" }}>{t("mlCardRole")}</div>
        </div>
        <span style={{ fontSize: "11px", fontWeight: 600, color: configured ? "#10B981" : "var(--color-text-secondary)" }}>
          {configured ? t("mlConfigured") : "Not set"}
        </span>
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: "8px", marginBottom: "8px" }}>
        <div style={{ position: "relative" }}>
          <input style={{ ...inp, paddingRight: "36px" }} type={flVisible ? "text" : "password"} placeholder={t("mlFlToken")} value={flToken} onChange={e => setFlToken(e.target.value)} />
          <button onClick={() => setFlVisible(v => !v)} style={{ position: "absolute", right: "8px", top: "50%", transform: "translateY(-50%)", background: "none", border: "none", cursor: "pointer", color: "var(--color-text-secondary)", padding: 0, display: "flex" }}>
            <Eye size={14} style={{ opacity: flVisible ? 1 : 0.5 }} />
          </button>
        </div>
        <div style={{ position: "relative" }}>
          <input style={{ ...inp, paddingRight: "36px" }} type={mVisible ? "text" : "password"} placeholder={t("ml369Token")} value={mToken} onChange={e => setMToken(e.target.value)} />
          <button onClick={() => setMVisible(v => !v)} style={{ position: "absolute", right: "8px", top: "50%", transform: "translateY(-50%)", background: "none", border: "none", cursor: "pointer", color: "var(--color-text-secondary)", padding: 0, display: "flex" }}>
            <Eye size={14} style={{ opacity: mVisible ? 1 : 0.5 }} />
          </button>
        </div>
        <div style={{ display: "flex", gap: "8px" }}>
          <button onClick={check} disabled={busy || !configured}
            style={{ padding: "8px 14px", borderRadius: "8px", border: "none", background: busy ? "rgba(255,255,255,0.06)" : "rgba(124,58,237,0.15)", color: busy ? "var(--color-text-secondary)" : "#7C3AED", fontSize: "12px", fontWeight: 600, cursor: busy ? "wait" : "pointer", display: "flex", alignItems: "center", gap: "5px" }}>
            <RefreshCw size={12} style={{ animation: busy ? "spin 1s linear infinite" : undefined }} /> {busy ? t("aparserChecking") : t("aparserTest")}
          </button>
          <a href="/magiclinks" style={{ padding: "8px 14px", borderRadius: "8px", border: "1px solid var(--color-border)", color: "var(--color-text-secondary)", fontSize: "12px", fontWeight: 600, textDecoration: "none", display: "flex", alignItems: "center" }}>{t("mlOpenOrders")}</a>
          <a href={MAGIC369_BOT_URL} target="_blank" rel="noopener noreferrer" style={{ padding: "8px 14px", borderRadius: "8px", border: "1px solid var(--color-border)", color: "var(--color-text-secondary)", fontSize: "12px", fontWeight: 600, textDecoration: "none", display: "flex", alignItems: "center", gap: "6px" }}>
            <img src="/partners/369market-logo.png" alt="" style={{ width: "16px", height: "16px", borderRadius: "4px", objectFit: "cover" }} />{t("ml369Bot")}
          </a>
          <a href={FIELDLINK_CABINET_URL} target="_blank" rel="noopener noreferrer" style={{ padding: "8px 14px", borderRadius: "8px", border: "1px solid var(--color-border)", color: "var(--color-text-secondary)", fontSize: "12px", fontWeight: 600, textDecoration: "none", display: "flex", alignItems: "center", gap: "6px" }}>
            <img src="/partners/fieldlink-logo.svg" alt="" style={{ width: "16px", height: "16px", borderRadius: "4px" }} />{t("mlFlCabinet")}
          </a>
        </div>
      </div>

      {status && (
        <div style={{ fontSize: "11px", fontFamily: "monospace", color: status.ok ? "#10B981" : "#f87171", marginBottom: "6px", wordBreak: "break-all" }}>
          {status.ok ? "✓ " : "✕ "}{status.text}
        </div>
      )}

      {!!mToken.trim() && <Magic369ReferralsPanel />}

      <div style={{ fontSize: "11px", color: "var(--color-text-secondary)", lineHeight: 1.5, marginBottom: "6px" }}>{t("mlCardHint")}</div>
      <div style={{ fontSize: "11px", color: "var(--color-text-tertiary)", lineHeight: 1.5 }}>
        📍 {t("mlCardInstr")}
      </div>
    </div>
  );
}

type ReferralsPayload = {
  configured: boolean;
  error?: string;
  summary?: { percent: number; referralsCount: number; depositsTotalMinor: number; earnedTotalMinor: number; paidTotalMinor: number; pendingTotalMinor: number };
  history?: { referralId: number; depositMinor: number; depositedAt: string | null; percent: number; rewardMinor: number; status: string }[];
  historyTotal?: number;
};

/** 369 Market referral earnings — read from the STORED 369Team key (server side), so it shows
 *  what the saved key earns, not what is typed in the field. */
function Magic369ReferralsPanel() {
  const { t } = useLanguage();
  const [data, setData] = useState<ReferralsPayload | null>(null);
  const [loading, setLoading] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/magiclinks/referrals", { cache: "no-store" });
      setData(await res.json());
    } catch (e) {
      setData({ configured: true, error: String((e as Error)?.message ?? e) });
    }
    setLoading(false);
  };
  useEffect(() => { void load(); }, []);

  const m = (minor: number) => `$${(minor / 100).toFixed(2)}`; // 369 "tokens" are US dollars
  const s = data?.summary;
  const cell: React.CSSProperties = { display: "flex", flexDirection: "column", gap: "2px", padding: "6px 8px", borderRadius: "6px", background: "rgba(255,255,255,0.03)", border: "1px solid var(--color-border)", minWidth: 0 };
  const lbl: React.CSSProperties = { fontSize: "10px", color: "var(--color-text-secondary)", textTransform: "uppercase", letterSpacing: "0.04em" };
  const val: React.CSSProperties = { fontSize: "13px", fontWeight: 700, color: "var(--color-text-primary)", fontFamily: "monospace" };

  if (data && !data.configured) return null;

  return (
    <div style={{ margin: "4px 0 10px", padding: "10px 12px", borderRadius: "8px", border: "1px solid var(--color-border)", background: "rgba(0,0,0,0.12)" }}>
      <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "8px" }}>
        <img src="/partners/369market-logo.png" alt="" style={{ width: "18px", height: "18px", borderRadius: "4px", objectFit: "cover" }} />
        <div style={{ fontSize: "12px", fontWeight: 700, color: "var(--color-text-primary)", flex: 1 }}>
          {t("ml369RefTitle")}{s ? ` · ${s.percent}%` : ""}
        </div>
        <button onClick={() => void load()} disabled={loading} title={t("ml369RefRefresh")}
          style={{ background: "none", border: "none", cursor: loading ? "wait" : "pointer", color: "var(--color-text-secondary)", padding: 2, display: "flex" }}>
          <RefreshCw size={12} style={{ animation: loading ? "spin 1s linear infinite" : undefined }} />
        </button>
      </div>

      {data?.error && <div style={{ fontSize: "11px", color: "#f87171", fontFamily: "monospace", wordBreak: "break-all" }}>✕ {data.error}</div>}
      {!data && <div style={{ fontSize: "11px", color: "var(--color-text-secondary)" }}>{t("loading")}</div>}

      {s && (
        <>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(90px, 1fr))", gap: "6px" }}>
            <div style={cell}><span style={lbl}>{t("ml369RefInvited")}</span><span style={val}>{s.referralsCount}</span></div>
            <div style={cell}><span style={lbl}>{t("ml369RefDeposits")}</span><span style={val}>{m(s.depositsTotalMinor)}</span></div>
            <div style={cell}><span style={lbl}>{t("ml369RefEarned")}</span><span style={val}>{m(s.earnedTotalMinor)}</span></div>
            <div style={cell}><span style={lbl}>{t("ml369RefPaid")}</span><span style={val}>{m(s.paidTotalMinor)}</span></div>
            <div style={cell}><span style={lbl}>{t("ml369RefPending")}</span><span style={{ ...val, color: s.pendingTotalMinor > 0 ? "#10B981" : val.color }}>{m(s.pendingTotalMinor)}</span></div>
          </div>
          {(data?.history?.length ?? 0) > 0 && (
            <div style={{ marginTop: "8px", display: "flex", flexDirection: "column", gap: "3px" }}>
              {data!.history!.map((r, i) => (
                <div key={i} style={{ display: "flex", gap: "8px", fontSize: "11px", fontFamily: "monospace", color: "var(--color-text-secondary)" }}>
                  <span>{r.depositedAt ? r.depositedAt.slice(0, 10) : "—"}</span>
                  <span>#{r.referralId}</span>
                  <span style={{ flex: 1 }}>{m(r.depositMinor)} × {r.percent}%</span>
                  <span style={{ color: "var(--color-text-primary)", fontWeight: 600 }}>+{m(r.rewardMinor)}</span>
                  <span style={{ color: r.status === "paid" ? "#10B981" : "#F59E0B" }}>{r.status === "paid" ? t("ml369RefPaid") : t("ml369RefPending")}</span>
                </div>
              ))}
              {(data?.historyTotal ?? 0) > (data?.history?.length ?? 0) && (
                <div style={{ fontSize: "10px", color: "var(--color-text-tertiary)" }}>… {data!.historyTotal! - data!.history!.length} {t("ml369RefMore")}</div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}

function ModelSelector() {  const { t } = useLanguage();
  type ModelGroup = { provider: string; name: string; models: { id: string; label: string }[] };
  const [groups, setGroups] = useState<ModelGroup[]>([]);
  const [loading, setLoading] = useState(false);
  const [fetchErr, setFetchErr] = useState(false);
  const [sel, setSel] = useState("");
  const [custom, setCustom] = useState("");
  const [saved, setSaved] = useState(false);
  // Read on mount only — reading localStorage during the initial render would make the
  // client's first pass diverge from the server-rendered (window-less) HTML and trigger
  // a hydration mismatch (React #418).
  const [hasProviders, setHasProviders] = useState(false);

  async function loadModels() {
    const providers = getConfiguredProviders();
    setHasProviders(providers.length > 0);
    if (!providers.length) { setGroups([]); return; }
    setLoading(true); setFetchErr(false);
    const results = await Promise.all(providers.map(async (p) => {
      try {
        const res = await fetch("/api/seo/models", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ provider: p.id, apiKey: p.key, baseUrl: p.baseUrl || undefined }) });
        const data = await res.json();
        if (!res.ok || !data.models?.length) { if (!res.ok) setFetchErr(true); return null; }
        return { provider: p.id, name: AI_PROVIDER_NAMES[p.id] || p.id, models: data.models as { id: string; label: string }[] };
      } catch { setFetchErr(true); return null; }
    }));
    setGroups(results.filter((r): r is ModelGroup => r !== null));
    setLoading(false);
  }

  useEffect(() => {
    const provider = localStorage.getItem("seoProvider") || "";
    const model = localStorage.getItem("seoModel") || "";
    if (model) setSel(provider ? `${provider}::${model}` : "__custom__");
    if (model && !provider) setCustom(model);
    loadModels();
     
  }, []);

  function flash() { setSaved(true); setTimeout(() => setSaved(false), 1500); }
  function choose(v: string) {
    setSel(v);
    if (v === "") { localStorage.removeItem("seoProvider"); localStorage.removeItem("seoModel"); flash(); return; }
    if (v === "__custom__") { return; }
    const [provider, ...rest] = v.split("::"); const id = rest.join("::");
    localStorage.setItem("seoProvider", provider); localStorage.setItem("seoModel", id); flash();
  }
  function saveCustom(v: string) { localStorage.removeItem("seoProvider"); localStorage.setItem("seoModel", v.trim()); flash(); }

  const inputBase: React.CSSProperties = { width: "100%", padding: "9px 12px", borderRadius: "8px", border: "1px solid var(--color-border)", background: "var(--color-card)", color: "var(--color-text-primary)", fontSize: "13px", outline: "none", boxSizing: "border-box" };

  return (
    <div style={{ marginBottom: "18px", paddingBottom: "16px", borderBottom: "1px solid var(--color-border)" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px" }}>
        <div style={{ fontSize: "13px", fontWeight: 700, color: "var(--color-text-primary)" }}>
          {t("seoModelLabel")}{saved && <span style={{ marginLeft: "8px", fontSize: "11px", color: "var(--color-accent-green)" }}>✓ {t("seoModelSaved")}</span>}
        </div>
        <button onClick={loadModels} disabled={loading} style={{ display: "flex", alignItems: "center", gap: "5px", padding: "5px 10px", borderRadius: "7px", border: "1px solid var(--color-border)", background: "transparent", color: "var(--color-text-secondary)", fontSize: "11px", cursor: "pointer" }}>
          <RefreshCw size={12} className={loading ? "spin" : undefined} /> {t("seoModelRefresh")}
        </button>
      </div>
      <div style={{ fontSize: "12px", color: "var(--color-text-secondary)", margin: "2px 0 8px" }}>{t("seoModelSub")}</div>

      <select value={sel} onChange={e => choose(e.target.value)} style={inputBase}>
        <option value="">{t("seoModelDefault")}</option>
        {groups.map(g => (
          <optgroup key={g.provider} label={g.name}>
            {g.models.map(m => <option key={g.provider + m.id} value={`${g.provider}::${m.id}`}>{m.label}</option>)}
          </optgroup>
        ))}
        <option value="__custom__">{t("seoModelCustom")}</option>
      </select>

      {sel === "__custom__" && (
        <input value={custom} onChange={e => setCustom(e.target.value)} onBlur={() => saveCustom(custom)} onKeyDown={e => e.key === "Enter" && saveCustom(custom)}
          placeholder={t("seoModelCustomPh")} style={{ ...inputBase, marginTop: "8px", fontFamily: "monospace" }} />
      )}

      <div style={{ fontSize: "11px", color: "var(--color-text-tertiary)", marginTop: "6px" }}>
        {loading ? t("seoModelLoading") : !hasProviders ? t("seoModelNoProviders") : fetchErr ? t("seoModelErrFetch") : t("seoModelLive")}
      </div>
    </div>
  );
}

function ToggleRowSetting({ label, desc, on, onToggle }: { label: string; desc: string; on: boolean; onToggle: () => void }) {
  return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "14px", padding: "10px 0" }}>
      <div style={{ minWidth: 0 }}>
        <div style={{ fontSize: "13px", fontWeight: 600, color: "var(--color-text-primary)" }}>{label}</div>
        <div style={{ fontSize: "12px", color: "var(--color-text-secondary)", marginTop: "2px" }}>{desc}</div>
      </div>
      <button onClick={onToggle} style={{ width: "42px", height: "24px", borderRadius: "999px", flexShrink: 0, border: "none", background: on ? "var(--color-accent-green)" : "var(--color-border)", position: "relative", cursor: "pointer", transition: "background 0.15s" }}>
        <span style={{ position: "absolute", top: "2px", left: on ? "20px" : "2px", width: "20px", height: "20px", borderRadius: "50%", background: "#fff", transition: "left 0.15s", boxShadow: "0 1px 3px rgba(0,0,0,0.3)" }} />
      </button>
    </div>
  );
}

/**
 * The one switch that makes the provider call log keep payloads.
 *
 * It is off by default and says why in the copy rather than in a doc nobody opens: capture stores
 * the prompt and the model's reply verbatim, so it is a debugging tool to be turned on for one
 * problem and off again — not a setting to leave on.
 *
 * The note about a running job is not padding. The value is resolved once, when a job or a
 * request starts, and carried for the length of that work, because the logger is synchronous and
 * cannot re-read a setting mid-call. So a generation that began before the switch was turned off
 * keeps capturing to its end. Stated here, where the switch is, instead of being discovered by
 * someone watching bodies keep appearing after they thought they had stopped it.
 *
 * `seoProviderLogBodies` rides SeoKeysSync's mirror to `User.seoSettings`, like the scheduled
 * warm-up before it, because the thing that reads it is a server process with no browser.
 */
export function BodyCaptureSetting() {
  const { t } = useLanguage();
  const [on, setOn] = useState(false);
  useEffect(() => { setOn((localStorage.getItem("seoProviderLogBodies") ?? "0") === "1"); }, []);
  const toggle = () => {
    const v = !on;
    setOn(v);
    // Written as "0" rather than removed: the mirror only pushes non-empty values, so an erased
    // key would leave the server's last "1" standing and capture would carry on server-side.
    localStorage.setItem("seoProviderLogBodies", v ? "1" : "0");
  };

  return (
    <div>
      <div style={{ fontSize: "13px", fontWeight: 700, color: "var(--color-text-primary)", marginBottom: "4px" }}>🧾 {t("seoLogBodiesTitle")}</div>
      <div style={{ fontSize: "12px", color: "var(--color-text-secondary)", margin: "0 0 4px" }}>{t("seoLogBodiesSub")}</div>
      <ToggleRowSetting label={t("seoLogBodiesLabel")} desc={t("seoLogBodiesDesc")} on={on} onToggle={toggle} />
      {on && (
        <div style={{ padding: "10px 12px", borderRadius: "8px", background: "rgba(245,158,11,0.08)", border: "1px solid rgba(245,158,11,0.25)", fontSize: "12px", color: "var(--color-text-secondary)", lineHeight: 1.55 }}>
          ⚠ {t("seoLogBodiesWarn")}
        </div>
      )}
    </div>
  );
}

function FactCheckSettings() {
  const { t } = useLanguage();
  const [autoFc, setAutoFc] = useState(true);
  const [autoImg, setAutoImg] = useState(true);
  const [hardRedact, setHardRedact] = useState(false);
  const [bearingOnly, setBearingOnly] = useState(true);
  const [reuseCorpus, setReuseCorpus] = useState(false);
  const [srcCount, setSrcCount] = useState(6);
  const [mech, setMech] = useState(true);
  const [mechRepair, setMechRepair] = useState(true);
  const [marks, setMarks] = useState(true);
  useEffect(() => {
    setAutoFc((localStorage.getItem("seoAutoFactcheck") ?? "1") !== "0");
    setAutoImg((localStorage.getItem("seoAutoImages") ?? "1") !== "0");
    setHardRedact((localStorage.getItem("seoHardRedact") ?? "0") === "1");
    setBearingOnly((localStorage.getItem("seoFactBearingOnly") ?? "1") !== "0");
    setReuseCorpus((localStorage.getItem("seoFactReuseCorpus") ?? "0") === "1");
    setSrcCount(parseInt(localStorage.getItem("seoFactSources") ?? "6", 10) || 6);
    setMech((localStorage.getItem("seoMechanics") ?? "1") !== "0");
    setMechRepair((localStorage.getItem("seoMechanicsRepair") ?? "1") !== "0");
    setMarks((localStorage.getItem("seoMarksScrub") ?? "1") !== "0");
  }, []);
  const toggleFc = () => { const v = !autoFc; setAutoFc(v); localStorage.setItem("seoAutoFactcheck", v ? "1" : "0"); };
  const toggleImg = () => { const v = !autoImg; setAutoImg(v); localStorage.setItem("seoAutoImages", v ? "1" : "0"); };
  const toggleRedact = () => { const v = !hardRedact; setHardRedact(v); localStorage.setItem("seoHardRedact", v ? "1" : "0"); };
  const toggleBearing = () => { const v = !bearingOnly; setBearingOnly(v); localStorage.setItem("seoFactBearingOnly", v ? "1" : "0"); };
  const toggleReuse = () => { const v = !reuseCorpus; setReuseCorpus(v); localStorage.setItem("seoFactReuseCorpus", v ? "1" : "0"); };
  const toggleMech = () => { const v = !mech; setMech(v); localStorage.setItem("seoMechanics", v ? "1" : "0"); };
  const toggleMechRepair = () => { const v = !mechRepair; setMechRepair(v); localStorage.setItem("seoMechanicsRepair", v ? "1" : "0"); };
  const toggleMarks = () => { const v = !marks; setMarks(v); localStorage.setItem("seoMarksScrub", v ? "1" : "0"); };
  const setSrc = (n: number) => { const v = Math.max(0, Math.min(10, n)); setSrcCount(v); localStorage.setItem("seoFactSources", String(v)); };

  return (
    <div style={{ marginBottom: "18px", paddingBottom: "16px", borderBottom: "1px solid var(--color-border)" }}>
      <div style={{ fontSize: "13px", fontWeight: 700, color: "var(--color-text-primary)", marginBottom: "4px" }}>🛡 {t("seoFcSettingsTitle")}</div>
      <ToggleRowSetting label={t("seoAutoFactcheckLabel")} desc={t("seoAutoFactcheckDesc")} on={autoFc} onToggle={toggleFc} />
      <ToggleRowSetting label={t("seoAutoImagesLabel")} desc={t("seoAutoImagesDesc")} on={autoImg} onToggle={toggleImg} />
      <ToggleRowSetting label={t("seoHardRedactLabel")} desc={t("seoHardRedactDesc")} on={hardRedact} onToggle={toggleRedact} />
      <ToggleRowSetting label={t("seoFactBearingLabel")} desc={t("seoFactBearingDesc")} on={bearingOnly} onToggle={toggleBearing} />
      <ToggleRowSetting label={t("seoFactReuseLabel")} desc={t("seoFactReuseDesc")} on={reuseCorpus} onToggle={toggleReuse} />
      <ToggleRowSetting label={t("seoMechanicsLabel")} desc={t("seoMechanicsDesc")} on={mech} onToggle={toggleMech} />
      {mech && <ToggleRowSetting label={t("seoMechanicsRepairLabel")} desc={t("seoMechanicsRepairDesc")} on={mechRepair} onToggle={toggleMechRepair} />}
      <ToggleRowSetting label={t("seoMarksScrubLabel")} desc={t("seoMarksScrubDesc")} on={marks} onToggle={toggleMarks} />
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "14px", padding: "10px 0" }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: "13px", fontWeight: 600, color: "var(--color-text-primary)" }}>{t("seoFactSourcesLabel")}</div>
          <div style={{ fontSize: "12px", color: "var(--color-text-secondary)", marginTop: "2px" }}>{t("seoFactSourcesDesc")}</div>
        </div>
        <input type="number" min={0} max={10} value={srcCount} onChange={e => setSrc(parseInt(e.target.value, 10) || 0)}
          style={{ width: "64px", padding: "8px 10px", borderRadius: "8px", border: "1px solid var(--color-border)", background: "var(--color-card)", color: "var(--color-text-primary)", fontSize: "13px", outline: "none", textAlign: "center", flexShrink: 0 }} />
      </div>
    </div>
  );
}

// Custom OpenAI-compatible provider (e.g. kie.ai): base URL + key + default model.
function CustomProviderCard() {
  const { t } = useLanguage();
  const [baseUrl, setBaseUrl] = useState("");
  const [key, setKey] = useState("");
  const [model, setModel] = useState("");
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    setBaseUrl(localStorage.getItem("aiBaseUrl_custom") || "");
    setKey(localStorage.getItem("aiKey_custom") || "");
    setModel(localStorage.getItem("aiModel_custom") || "");
  }, []);
  const save = () => {
    localStorage.setItem("aiBaseUrl_custom", baseUrl.trim());
    localStorage.setItem("aiKey_custom", key.trim());
    localStorage.setItem("aiModel_custom", model.trim());
    setSaved(true); setTimeout(() => setSaved(false), 1500);
  };
  const inp: React.CSSProperties = { width: "100%", padding: "9px 11px", borderRadius: "8px", border: "1px solid var(--color-border)", background: "var(--color-card)", color: "var(--color-text-primary)", fontSize: "13px", outline: "none", boxSizing: "border-box", fontFamily: "monospace" };
  return (
    <div style={{ marginBottom: "18px", paddingBottom: "16px", borderBottom: "1px solid var(--color-border)" }}>
      <div style={{ fontSize: "13px", fontWeight: 700, color: "var(--color-text-primary)", marginBottom: "4px" }}>🔌 {t("seoCustomProviderTitle")}</div>
      <div style={{ fontSize: "12px", color: "var(--color-text-secondary)", margin: "0 0 10px" }}>{t("seoCustomProviderSub")}</div>
      <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
        <input style={inp} placeholder="https://api.kie.ai/v1" value={baseUrl} onChange={e => setBaseUrl(e.target.value)} />
        <input style={inp} type="password" placeholder={t("seoCustomKeyPh")} value={key} onChange={e => setKey(e.target.value)} />
        <input style={inp} placeholder={t("seoCustomModelPh")} value={model} onChange={e => setModel(e.target.value)} />
        <button onClick={save} style={{ alignSelf: "flex-start", padding: "8px 16px", borderRadius: "8px", border: "none", background: saved ? "rgba(16,185,129,0.2)" : "var(--color-accent-blue)", color: saved ? "#10B981" : "var(--color-on-accent)", fontSize: "12px", fontWeight: 600, cursor: "pointer" }}>{saved ? `✓ ${t("seoModelSaved")}` : t("seoSave")}</button>
      </div>
    </div>
  );
}

// Per-task default provider/model — set once, applied on every generation of that task type.
// Rows come from the AI_TASKS registry rather than being listed here, because the two used to
// drift: this table offered four tasks while getTaskCreds read five, so `seoTaskModel_landing`
// could be read but never written and the Landing tool silently ignored what the user thought
// they had configured. See lib/seo/aiTasks.ts.
function PerTaskProviders() {
  const { t } = useLanguage();
  const [vals, setVals] = useState<Record<string, { provider: string; model: string }>>({});
  const [opts, setOpts] = useState<string[]>([]);
  // provider id → its live model list, so the model column can be a picker instead of a
  // free-text box. Typing a model id by hand is how you end up pinned to a model the provider
  // retired: the call keeps succeeding against a stale alias, or fails with a 404 that surfaces
  // as "the tool is broken".
  const [modelsBy, setModelsBy] = useState<Record<string, ModelOpt[]>>({});
  const [globalProvider, setGlobalProvider] = useState("");
  const [globalModel, setGlobalModel] = useState("");

  useEffect(() => {
    const configuredProviders = getConfiguredProviders();
    const configured = configuredProviders.map(p => p.id);
    const custom = (localStorage.getItem("aiKey_custom") || "") && (localStorage.getItem("aiBaseUrl_custom") || "");
    setOpts([...configured, ...(custom ? ["custom"] : [])].filter((v, i, a) => a.indexOf(v) === i));
    setGlobalProvider(localStorage.getItem("seoProvider") || localStorage.getItem("aiProvider") || "");
    setGlobalModel(localStorage.getItem("seoModel") || "");
    const v: Record<string, { provider: string; model: string }> = {};
    for (const { id } of AI_TASKS) {
      v[id] = { provider: localStorage.getItem(`seoTaskProvider_${id}`) || "", model: localStorage.getItem(`seoTaskModel_${id}`) || "" };
    }
    setVals(v);

    Promise.all(configuredProviders.map(async p => {
      try {
        const res = await fetch("/api/seo/models", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ provider: p.id, apiKey: p.key, baseUrl: p.baseUrl || undefined }),
        });
        const d = await res.json();
        const list: ModelOpt[] = Array.isArray(d?.models) ? d.models : [];
        return [p.id, p.id === "openai" ? rankModels(list) : list] as const;
      } catch { return [p.id, [] as ModelOpt[]] as const; }
    })).then(pairs => setModelsBy(Object.fromEntries(pairs.filter(([, l]) => l.length))));
  }, []);
  const setTask = (id: string, patch: Partial<{ provider: string; model: string }>) => {
    setVals(prev => {
      const next = { ...prev, [id]: { ...prev[id], ...patch } };
      const cur = next[id];
      if (cur.provider) localStorage.setItem(`seoTaskProvider_${id}`, cur.provider); else localStorage.removeItem(`seoTaskProvider_${id}`);
      if (cur.model.trim()) localStorage.setItem(`seoTaskModel_${id}`, cur.model.trim()); else localStorage.removeItem(`seoTaskModel_${id}`);
      return next;
    });
  };
  const sel: React.CSSProperties = { padding: "7px 9px", borderRadius: "8px", border: "1px solid var(--color-border)", background: "var(--color-card)", color: "var(--color-text-primary)", fontSize: "12px", outline: "none", width: "100%", boxSizing: "border-box" };

  return (
    <div style={{ marginBottom: "18px", paddingBottom: "16px", borderBottom: "1px solid var(--color-border)" }}>
      <div style={{ fontSize: "13px", fontWeight: 700, color: "var(--color-text-primary)", marginBottom: "4px" }}>🎛 {t("seoPerTaskTitle")}</div>
      <div style={{ fontSize: "12px", color: "var(--color-text-secondary)", margin: "0 0 12px" }}>{t("seoPerTaskSub")}</div>

      <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
        {AI_TASKS.map(task => {
          const cur = vals[task.id] ?? { provider: "", model: "" };
          const effectiveProvider = cur.provider || globalProvider;
          // Exactly the chain resolveTaskCreds() walks, restated so the row can show its own
          // outcome — a per-task provider with no per-task model still inherits the global
          // model, and that surprises people until it is written down.
          const effectiveModel = cur.model || globalModel;
          return (
            <div key={task.id} style={{ display: "grid", gridTemplateColumns: "1.15fr 1fr 1fr", gap: "8px", alignItems: "start" }}>
              <div style={{ paddingRight: "6px" }}>
                <div style={{ fontSize: "12px", color: "var(--color-text-primary)", fontWeight: 600 }}>{t(task.labelKey as never)}</div>
                <div style={{ fontSize: "11px", color: "var(--color-text-secondary)", lineHeight: 1.45, marginTop: "2px" }}>
                  {t(task.descKey as never)}
                </div>
                <div style={{ fontSize: "10.5px", color: "var(--color-text-tertiary)", marginTop: "3px" }}>
                  {t("seoTaskUsedBy")}: {task.usedByKey ? t(task.usedByKey as never) : pathsForTask(task.id).map(p => p.replace("/seo-tools/", "")).join(", ") || "—"}
                </div>
              </div>

              <select style={sel} value={cur.provider} onChange={e => setTask(task.id, { provider: e.target.value, model: "" })}>
                <option value="">
                  {globalProvider
                    ? `${t("seoTaskDefaultProvider")} — ${AI_PROVIDER_NAMES[globalProvider] || globalProvider}`
                    : t("seoTaskDefaultProvider")}
                </option>
                {opts.map(o => <option key={o} value={o}>{AI_PROVIDER_NAMES[o] || o}</option>)}
              </select>

              <div>
                <TaskModelField
                  value={cur.model}
                  models={modelsBy[effectiveProvider] ?? []}
                  onChange={m => setTask(task.id, { model: m })}
                />
                <div style={{ fontSize: "10.5px", color: "var(--color-text-tertiary)", marginTop: "4px", lineHeight: 1.4, wordBreak: "break-word" }}>
                  {effectiveProvider
                    ? `→ ${AI_PROVIDER_NAMES[effectiveProvider] || effectiveProvider} · ${effectiveModel || t("seoModelBadgeProviderDefault")}`
                    : t("seoTaskNoProvider")}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// Model cell for one task row: a picker when we could list the provider's models, a free-text
// box when we could not (no key for that provider yet, or an OpenAI-compatible endpoint with no
// /models listing). A value the list does not contain is kept and shown rather than dropped —
// silently discarding a saved setting because the list came back short is worse than showing an
// id we cannot vouch for.
function TaskModelField({ value, models, onChange }: { value: string; models: ModelOpt[]; onChange: (m: string) => void }) {
  const { t } = useLanguage();
  const [free, setFree] = useState(false);
  const sel: React.CSSProperties = { padding: "7px 9px", borderRadius: "8px", border: "1px solid var(--color-border)", background: "var(--color-card)", color: "var(--color-text-primary)", fontSize: "12px", outline: "none", width: "100%", boxSizing: "border-box" };

  if (!models.length || free) {
    return (
      <input
        style={{ ...sel, fontFamily: "monospace" }}
        placeholder={t("seoTaskModelPh")}
        value={value}
        autoFocus={free}
        onBlur={() => setFree(false)}
        onChange={e => onChange(e.target.value)}
      />
    );
  }

  const known = models.some(m => m.id === value);
  return (
    <select style={sel} value={value} onChange={e => (e.target.value === "__custom__" ? setFree(true) : onChange(e.target.value))}>
      <option value="">{t("seoTaskModelDefault")}</option>
      {value && !known && <option value={value}>{value}</option>}
      {models.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}
      <option value="__custom__">{t("seoTaskModelCustom")}</option>
    </select>
  );
}

const SERP_PROVIDER_LIST: [string, string][] = [["searxng", "SearXNG"], ["serper", "Serper.dev"], ["dataforseo", "DataForSEO"], ["scrapingrobot", "ScrapingRobot"], ["goanyapi", "GoAnyAPI"], ["jsonseo", "jsonseo"]];

/**
 * Providers Rank Tracker will not accept, mirroring `RANK_UNSUPPORTED` in lib/rank.ts.
 *
 * Duplicated on purpose rather than imported: this file is a client component and rank.ts pulls
 * in Prisma. The server is the one that enforces it — this copy exists only so the dropdown can
 * say so before the user picks, instead of after a week of empty charts.
 */
const RANK_UNSUPPORTED_PROVIDERS = new Set(["goanyapi", "searxng"]);

// What Rank Tracker can run on — shared with the quick switch on the Positions tab. The
// RANK_UNSUPPORTED_PROVIDERS set above stays as the message carrier: the server refuses
// GoAnyAPI regardless of what any list offers, and this copy exists so the dropdown can say so
// before the user picks.

function providerPillStyle(isActive: boolean): React.CSSProperties {
  return {
    padding: "7px 14px", borderRadius: "8px", fontSize: "12px", fontWeight: 600, cursor: "pointer",
    border: `1px solid ${isActive ? "var(--color-accent-blue)" : "var(--color-border)"}`,
    background: isActive ? "color-mix(in srgb, var(--color-accent-blue) 10%, transparent)" : "transparent",
    color: isActive ? "var(--color-accent-blue)" : "var(--color-text-secondary)",
  };
}

// The SERP / scraping key cards (Settings → SERP & scraping). The tab supplies the heading;
// the pickers that choose WHICH of these keys a feature uses sit above them in the same tab.
function SearxngCard() {
  const { t } = useLanguage();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{
    ok: boolean; baseUrl?: string; resultCount?: number; engines?: string[];
    latencyMs?: number; error?: string; errorDetail?: string;
  } | null>(null);

  async function check() {
    setBusy(true);
    try {
      const response = await fetch("/api/seo/serp/searxng/status", { cache: "no-store" });
      const data = await response.json().catch(() => null);
      setStatus(response.ok && data ? data : { ok: false, error: `HTTP ${response.status}` });
    } catch (error) {
      setStatus({ ok: false, error: String((error as Error)?.message ?? error) });
    }
    setBusy(false);
  }

  useEffect(() => {
    void check();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const ok = !!status?.ok;
  return (
    <div style={{ padding: "16px", borderRadius: "10px", border: `1px solid ${ok ? "#0ea5e940" : "var(--color-border)"}`, background: ok ? "#0ea5e908" : "rgba(255,255,255,0.02)" }}>
      <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "12px" }}>
        <div style={{ width: "30px", height: "30px", borderRadius: "8px", background: "#0ea5e920", border: "1px solid #0ea5e940", display: "flex", alignItems: "center", justifyContent: "center", fontSize: "13px", fontWeight: 700, color: "#0ea5e9", flexShrink: 0 }}>S</div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: "13px", fontWeight: 700, color: "var(--color-text-primary)" }}>SearXNG</div>
          <div style={{ fontSize: "11px", color: "var(--color-text-secondary)" }}>{t("seoRoleSearxng")}</div>
        </div>
        {ok
          ? <span style={{ display: "flex", alignItems: "center", gap: "4px", fontSize: "11px", color: "#10B981", fontWeight: 600 }}><CheckCircle size={12} color="#10B981" /> {t("seoSearxngOk")}</span>
          : <span style={{ fontSize: "11px", color: "var(--color-text-secondary)" }}>{t("seoSearxngNoKey")}</span>}
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap", marginBottom: "8px" }}>
        <code style={{ fontSize: "12px", fontFamily: "monospace", color: "var(--color-text-secondary)" }}>
          {status?.baseUrl || t("seoSearxngChecking")}
        </code>
        <button onClick={check} disabled={busy}
          style={{ padding: "6px 12px", borderRadius: "8px", border: "none", background: busy ? "rgba(255,255,255,0.06)" : "#0ea5e925", color: busy ? "var(--color-text-secondary)" : "#0ea5e9", fontSize: "12px", fontWeight: 600, cursor: busy ? "wait" : "pointer", display: "flex", alignItems: "center", gap: "5px" }}>
          <RefreshCw size={12} style={{ animation: busy ? "spin 1s linear infinite" : undefined }} /> {busy ? t("seoSearxngChecking") : t("seoSearxngTest")}
        </button>
      </div>

      <p style={{ fontSize: "12px", color: "var(--color-text-secondary)", margin: "0 0 6px", lineHeight: 1.55 }}>
        {t("seoSearxngNote")}
      </p>
      {status && (
        <div style={{ fontSize: "11px", color: ok ? "var(--color-text-secondary)" : "var(--color-warning)", lineHeight: 1.5 }}>
          {ok
            ? `${status.latencyMs ?? 0} ms · ${status.resultCount ?? 0} · ${t("seoSearxngEngines")}: ${(status.engines || []).join(", ")}`
            : `${t("seoSearxngFail")}${status.error ? ` — ${status.error}` : ""}${status.errorDetail ? `: ${status.errorDetail}` : ""}`}
        </div>
      )}
    </div>
  );
}

export function SeoProviderKeysSection() {
  const { t } = useLanguage();
  return (
    <div>
      <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
        <SearxngCard />
        {SEO_PROVIDERS.map(p => <SeoKeyCard key={p.id} provider={p} />)}
        <AparserCard />
        <Crawl4aiCard />
      </div>
      <div style={{ marginTop: "14px", padding: "11px 14px", borderRadius: "8px", background: "rgba(16,163,127,0.06)", border: "1px solid rgba(16,163,127,0.18)", fontSize: "12px", color: "var(--color-text-secondary)", lineHeight: 1.6 }}>
        💡 {t("seoSetTip")}
      </div>
    </div>
  );
}


export function AeoProviderKeysSection() {
  const { t } = useLanguage();
  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "4px" }}>
        <Sparkles size={17} color="#8B5CF6" />
        <h3 style={{ fontSize: "15px", fontWeight: 700, color: "var(--color-text-primary)", margin: 0 }}>{t("seoAeoSectionTitle")}</h3>
      </div>
      <p style={{ fontSize: "13px", color: "var(--color-text-secondary)", margin: "0 0 14px" }}>{t("seoAeoSectionDesc")}</p>
      <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
        {AEO_PROVIDERS.map(p => <SeoKeyCard key={p.id} provider={p} />)}
      </div>
    </div>
  );
}

/**
 * Everything about how AI text is produced once a key exists: the default model, an
 * OpenAI-compatible custom endpoint, per-task overrides and the fact-check pipeline.
 * Rendered under the provider keys in Settings → AI models.
 */
export function AiGenerationSettings() {
  return (
    <>
      <ModelSelector />
      <CustomProviderCard />
      <PerTaskProviders />
      <FactCheckSettings />
    </>
  );
}

/** Which configured SERP key each feature uses — Settings → SERP & scraping, above the keys. */
export function SerpProviderPicker() {
  const { t } = useLanguage();
  const [active, setActive] = useState("serper");
  // Rank Tracker can use its own SERP provider, independent from the one used for content
  // generation/analysis (e.g. a free-tier provider for frequent daily position checks, a
  // pricier one for occasional content research). Empty string = inherit the active provider.
  const [rankActive, setRankActive] = useState("");
  // Second provider for checks the first could not answer (captcha, 503, "try again later").
  const [rankFallback, setRankFallback] = useState("");
  useEffect(() => {
    setActive(localStorage.getItem("seoSerpProvider") || "serper");
    setRankActive(localStorage.getItem("seoSerpProvider_rank") || "");
    setRankFallback(localStorage.getItem("seoSerpProvider_rankFallback") || "");
  }, []);
  const setRankFallbackProvider = (id: string) => {
    setRankFallback(id);
    if (id) localStorage.setItem("seoSerpProvider_rankFallback", id);
    else localStorage.removeItem("seoSerpProvider_rankFallback");
  };
  const setProvider = (id: string) => { setActive(id); localStorage.setItem("seoSerpProvider", id); };
  const setRankProvider = (id: string) => {
    setRankActive(id);
    if (id) localStorage.setItem("seoSerpProvider_rank", id);
    else localStorage.removeItem("seoSerpProvider_rank");
  };
  const activeName = SERP_PROVIDER_LIST.find(([id]) => id === active)?.[1] ?? active;

  return (
    <div>
      <div style={{ marginBottom: "14px" }}>
        <div style={{ fontSize: "11px", fontWeight: 600, color: "var(--color-text-secondary)", textTransform: "uppercase", letterSpacing: "0.04em", marginBottom: "7px" }}>{t("seoSetActiveProvider")}</div>
        <div style={{ display: "flex", gap: "8px" }}>
          {SERP_PROVIDER_LIST.map(([id, name]) => (
            <button key={id} onClick={() => setProvider(id)} style={providerPillStyle(active === id)}>{name}</button>
          ))}
        </div>
      </div>

      <div>
        <div style={{ fontSize: "11px", fontWeight: 600, color: "var(--color-text-secondary)", textTransform: "uppercase", letterSpacing: "0.04em", marginBottom: "4px" }}>{t("seoSetRankProvider")}</div>
        <p style={{ fontSize: "12px", color: "var(--color-text-secondary)", margin: "0 0 8px" }}>{t("seoSetRankProviderDesc")}</p>
        <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
          <button onClick={() => setRankProvider("")} style={providerPillStyle(rankActive === "")}>
            {t("seoSetRankProviderInherit")} ({activeName})
          </button>
          {RANK_PROVIDER_LIST.map(([id, name]) => (
            <button key={id} onClick={() => setRankProvider(id)} style={providerPillStyle(rankActive === id)}>{name}</button>
          ))}
        </div>
        {rankActive === "aparser" && (
          <p style={{ fontSize: "12px", color: "var(--color-text-secondary)", margin: "8px 0 0" }}>{t("seoSetRankAparserNote")}</p>
        )}
        <div style={{ fontSize: "11px", fontWeight: 600, color: "var(--color-text-secondary)", textTransform: "uppercase", letterSpacing: "0.04em", margin: "14px 0 4px" }}>{t("seoSetRankFallback")}</div>
        <p style={{ fontSize: "12px", color: "var(--color-text-secondary)", margin: "0 0 8px" }}>{t("seoSetRankFallbackDesc")}</p>
        <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
          <button onClick={() => setRankFallbackProvider("")} style={providerPillStyle(rankFallback === "")}>
            {t("seoSetRankFallbackNone")}
          </button>
          {RANK_PROVIDER_LIST.filter(([id]) => id !== (rankActive || active)).map(([id, name]) => (
            <button key={id} onClick={() => setRankFallbackProvider(id)} style={providerPillStyle(rankFallback === id)}>{name}</button>
          ))}
        </div>
        {RANK_UNSUPPORTED_PROVIDERS.has(active) && (
          <p style={{ fontSize: "12px", color: "var(--color-warning)", margin: "8px 0 0" }}>
            {activeName} does not expose the depth and location controls Rank Tracker needs, so it
            cannot be used here — it will fall back to another configured SERP key. Positions elsewhere
            in the app are unaffected.
          </p>
        )}
      </div>

    </div>
  );
}
