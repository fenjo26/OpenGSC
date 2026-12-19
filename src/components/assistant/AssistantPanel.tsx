"use client";
// The assistant's chat window: what it says while it works, and what it asks before it acts.
//
// Presentational on purpose — the dock that renders it owns the conversation (the run loop, the
// history, the open chat's id). The one piece of state kept here is which held actions the user
// has ticked, and it lives inside the confirmation block so it resets with every new one.
//
// A tool call is one line with an outcome; what the tool returned is not shown. The person reads
// the model's answer, the model reads the data — except for a call that is waiting, where what
// will run must be readable before "Run" is pressed.

import React, { useEffect, useMemo, useRef, type CSSProperties } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle, CheckCircle2, Clock3, History, Loader2, Minus, Plus, Send, Settings, ShieldAlert, Sparkles, Square, Trash2, Wrench, X,
} from "lucide-react";
import type { AssistantState, PendingCall } from "@/lib/assistant/agent";
import type { AssistantStatus } from "@/lib/assistant/service";
import type { Greeting } from "@/lib/assistant/greeting";
import { toolLabel } from "@/lib/assistant/assistantMap";
import { AI_PROVIDER_NAMES } from "@/lib/seo/keys";
import { useLanguage } from "@/lib/i18n/LanguageProvider";
import AssistantMarkdown from "./AssistantMarkdown";
import { argsPreview, costKind, describeCall } from "./actionCards";
import { formatNumber, formatPct, tr, type T } from "./assistantI18n";

export interface Chip {
  label: string;
  prompt: string;
}

export interface PanelProps {
  status: AssistantStatus;
  state: AssistantState | null;
  /** undefined while loading; null when it could not be read. */
  greeting: Greeting | null | undefined;
  chips: Chip[];
  history: { id: string; title: string }[] | null;
  busy: boolean;
  error: string | null;
  input: string;
  setInput: (v: string) => void;
  onSend: (text: string) => void;
  onRetry: () => void;
  /** The user stopped a run that was not finished; this asks for its next turn. */
  paused: boolean;
  onContinue: () => void;
  onStop: () => void;
  onConfirm: (approve: boolean, skip: string[]) => void;
  onNewChat: () => void;
  onToggleHistory: () => void;
  onOpenChat: (id: string) => void;
  onDeleteChat: (id: string) => void;
  onClose: () => void;
  /** Shown once a run that changed something has finished — the page behind will not refresh itself. */
  refreshHint: boolean;
  /** Position and size, from the dock's geometry. */
  box: CSSProperties;
}

const MUTED = { color: "var(--color-text-secondary)" };
const TERTIARY = { color: "var(--color-text-tertiary)" };
const SOFT = { background: "var(--color-bg-secondary)", borderRadius: 12 };
const PRE: CSSProperties = { ...SOFT, margin: 0, padding: "6px 8px", fontSize: 11, whiteSpace: "pre-wrap", overflowWrap: "anywhere", maxHeight: 140, overflow: "auto" };

function IconButton({ title, onClick, icon, testId }: { title: string; onClick: () => void; icon: React.ReactNode; testId: string }) {
  return (
    <button
      type="button" title={title} aria-label={title} onClick={onClick} data-testid={testId}
      style={{ display: "flex", alignItems: "center", justifyContent: "center", width: 28, height: 28, borderRadius: 8, border: "none", background: "transparent", color: "var(--color-text-secondary)", cursor: "pointer", padding: 0 }}
    >
      {icon}
    </button>
  );
}

/** One held call: what will run, what it costs, and — when several wait — whether to run it. */
function HeldCall({ call, kept, onKeep, showKeep, t }: { call: PendingCall; kept: boolean; onKeep: (v: boolean) => void; showKeep: boolean; t: T }) {
  const [showArgs, setShowArgs] = React.useState(false);
  const label = toolLabel(call.name);
  const described = describeCall(call.name, call.args, key => tr(t, key));
  const cost = call.paid ? costKind(call.name) : null;
  return (
    <div style={{ display: "flex", alignItems: "flex-start", gap: 8 }} data-testid="asst-held-call">
      {showKeep && (
        <input
          type="checkbox" checked={kept} onChange={e => onKeep(e.target.checked)}
          title={t("asstConfirmSkip")} aria-label={t("asstConfirmSkip")}
          style={{ marginTop: 3, flexShrink: 0 }}
        />
      )}
      <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 3 }}>
        <div style={{ fontWeight: 600, overflowWrap: "anywhere" }}>
          {tr(t, label.verbKey)}: {label.object}
        </div>
        {cost && (
          <div style={{ fontSize: 11, color: "var(--color-accent-orange)" }}>
            {tr(t, "asstConfirmPaid", { cost: tr(t, cost === "ai" ? "asstCostAi" : cost === "serp" ? "asstCostSerp" : "asstCostMetrics") })}
          </div>
        )}
        {call.danger && <div style={{ fontSize: 11, color: "var(--color-danger)" }}>{t("asstConfirmDanger")}</div>}
        {described ? (
          <>
            <div style={MUTED}>{tr(t, described.key, described.vars)}</div>
            <button
              type="button" onClick={() => setShowArgs(v => !v)}
              style={{ alignSelf: "flex-start", border: "none", background: "none", padding: 0, fontSize: 11, color: "var(--color-accent-blue)", cursor: "pointer", textDecoration: "underline" }}
            >
              {t(showArgs ? "asstConfirmHideArgs" : "asstConfirmArgs")}
            </button>
            {showArgs && <pre style={PRE}>{argsPreview(call.args)}</pre>}
          </>
        ) : (
          // A tool nobody has written a sentence for: the arguments are the honest description.
          <pre style={PRE}>{argsPreview(call.args)}</pre>
        )}
      </div>
    </div>
  );
}

function ConfirmBlock({ pending, busy, onConfirm, t }: { pending: PendingCall[]; busy: boolean; onConfirm: (approve: boolean, skip: string[]) => void; t: T }) {
  const [skipped, setSkipped] = React.useState<Record<string, boolean>>({});
  const showKeep = pending.length > 1;
  const keptCount = pending.filter(p => !skipped[p.id]).length;
  const anyPaid = pending.some(p => p.paid);
  const tone = pending.some(p => p.danger) ? "var(--color-danger)" : anyPaid ? "var(--color-accent-orange)" : "var(--color-accent-blue)";
  return (
    <div data-testid="asst-confirm" style={{ border: `1px solid ${tone}`, borderRadius: 12, padding: 10, display: "flex", flexDirection: "column", gap: 8 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, fontWeight: 600 }}>
        <ShieldAlert size={15} style={{ color: tone, flexShrink: 0 }} />
        <span>{tr(t, "asstConfirmTitle", { n: pending.length })}</span>
      </div>
      {pending.map(p => (
        <HeldCall key={p.id} call={p} kept={!skipped[p.id]} onKeep={v => setSkipped(s => ({ ...s, [p.id]: !v }))} showKeep={showKeep} t={t} />
      ))}
      {anyPaid && <div style={{ ...TERTIARY, fontSize: 11 }}>{t("asstConfirmAsync")}</div>}
      <div style={{ display: "flex", gap: 8 }}>
        <button
          type="button" disabled={busy || keptCount === 0} onClick={() => onConfirm(true, pending.filter(p => skipped[p.id]).map(p => p.id))}
          data-testid="asst-approve"
          style={{ padding: "6px 14px", borderRadius: 8, border: "none", background: "var(--color-accent-blue)", color: "var(--color-on-accent)", fontSize: 12, fontWeight: 600, cursor: busy || keptCount === 0 ? "default" : "pointer", opacity: busy || keptCount === 0 ? 0.6 : 1 }}
        >
          {t("asstConfirmRun")}
        </button>
        <button
          type="button" disabled={busy} onClick={() => onConfirm(false, [])} data-testid="asst-decline"
          style={{ padding: "6px 14px", borderRadius: 8, border: "1px solid var(--color-border)", background: "var(--color-card)", color: "var(--color-text-primary)", fontSize: 12, fontWeight: 600, cursor: "pointer" }}
        >
          {t("asstConfirmCancel")}
        </button>
      </div>
    </div>
  );
}

function ToolLine({ name, status, t }: { name: string; status: string; t: T }) {
  const label = toolLabel(name);
  const muted = { color: "var(--color-text-tertiary)", flexShrink: 0 } as const;
  const icon = status === "ok" ? <CheckCircle2 size={13} style={{ color: "var(--color-success)", flexShrink: 0 }} />
    : status === "error" ? <AlertTriangle size={13} style={{ color: "var(--color-danger)", flexShrink: 0 }} />
      : status === "declined" ? <Minus size={13} style={muted} />
        : status === "deferred" ? <Clock3 size={13} style={muted} />
          : <Wrench size={13} style={muted} />;
  const suffix = status === "declined" ? ` · ${t("asstToolDeclined")}`
    : status === "deferred" ? ` · ${t("asstToolDeferred")}`
      : status === "error" ? ` · ${t("asstToolErr")}`
        : status === "pending" ? ` · ${t("asstToolPending")}` : "";
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11.5, color: "var(--color-text-secondary)" }} data-status={status}>
      {icon}
      <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={`${label.object}${suffix}`}>
        {tr(t, label.verbKey)}: {label.object}{suffix}
      </span>
    </div>
  );
}

function GreetingCard({ greeting, lang, chips, busy, onSend, t }: { greeting: Greeting; lang: string; chips: Chip[]; busy: boolean; onSend: (s: string) => void; t: T }) {
  const nf = (n: number) => formatNumber(n, lang);
  const pct = greeting.clicks ? formatPct(greeting.clicks.pct) : "";
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }} data-testid="asst-greeting">
      <div style={{ ...SOFT, padding: "10px 12px", display: "flex", flexDirection: "column", gap: 4, ...MUTED }}>
        <div style={{ fontWeight: 600, color: "var(--color-text-primary)" }}>{t("asstHello")}</div>
        {greeting.sites > 0 && <div>{tr(t, "asstGSites", { n: nf(greeting.sites) })}</div>}
        {greeting.clicks ? (
          <div>
            {tr(t, "asstGClicks", { cur: nf(greeting.clicks.cur), prev: nf(greeting.clicks.prev) })}
            {pct && (
              <span style={{ color: (greeting.clicks.pct ?? 0) < 0 ? "var(--color-danger)" : "var(--color-success)", fontWeight: 600 }}> {pct}</span>
            )}
          </div>
        ) : (
          <div>{t("asstGNoData")}</div>
        )}
        {greeting.dropper && (
          <div style={{ color: "var(--color-danger)" }}>{tr(t, "asstGDropper", { site: greeting.dropper.host, prev: nf(greeting.dropper.prev), cur: nf(greeting.dropper.cur) })}</div>
        )}
        {greeting.gainer && (
          <div style={{ color: "var(--color-success)" }}>{tr(t, "asstGGainer", { site: greeting.gainer.host, prev: nf(greeting.gainer.prev), cur: nf(greeting.gainer.cur) })}</div>
        )}
        {greeting.alerts7d > 0 && <div>{tr(t, "asstGAlerts", { n: nf(greeting.alerts7d) })}</div>}
        <div style={{ paddingTop: 2 }}>{t("asstGOffer")}</div>
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
        {chips.map((c, i) => (
          <button
            key={i} type="button" disabled={busy} onClick={() => onSend(c.prompt)} data-testid="asst-chip"
            style={{ fontSize: 12, padding: "5px 10px", borderRadius: 999, border: "1px solid var(--color-border)", background: "transparent", color: "var(--color-accent-blue)", cursor: "pointer", textAlign: "left" }}
          >
            {c.label}
          </button>
        ))}
      </div>
    </div>
  );
}

export default function AssistantPanel(props: PanelProps) {
  const { t, language } = useLanguage();
  const router = useRouter();
  const {
    status, state, greeting, chips, history, busy, paused, error, input, setInput, onSend, onRetry, onContinue, onStop,
    onConfirm, onNewChat, onToggleHistory, onOpenChat, onDeleteChat, onClose, refreshHint, box,
  } = props;
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const messages = state?.messages ?? [];
  const pending = useMemo(() => (state?.status === "confirm" ? state.pending : []), [state]);
  const usable = status.configured && status.ready;
  const showGreeting = usable && messages.length === 0;

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  // Follow the conversation while it runs, without yanking the view back once the person has scrolled up.
  // Whether the person was at the end is read from their own scrolling, not after the update: a
  // tall answer or a confirmation card would otherwise push the end out of reach of the check.
  // A held action is always brought into view — it waits for them.
  const atEnd = useRef(true);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (atEnd.current || busy || state?.status === "confirm") el.scrollTop = el.scrollHeight;
  }, [state, busy, error, showGreeting]);

  const submit = () => {
    const msg = input.trim();
    if (!msg || busy) return;
    onSend(msg);
  };

  const provider = AI_PROVIDER_NAMES[status.provider] || status.provider;
  const model = status.model || t("seoModelBadgeProviderDefault");
  const pendingIds = pending.map(p => p.id).join(",");

  return (
    <div
      data-testid="asst-panel" role="dialog" aria-label={t("asstTitle")}
      style={{ position: "fixed", display: "flex", flexDirection: "column", borderRadius: 16, overflow: "hidden", background: "var(--color-card)", border: "1px solid var(--color-border)", boxShadow: "0 20px 60px rgba(0,0,0,0.28)", zIndex: 60, ...box }}
    >
      {/* header */}
      <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "10px 10px 10px 12px", borderBottom: "1px solid var(--color-border)" }}>
        <div style={{ width: 28, height: 28, borderRadius: 9, display: "flex", alignItems: "center", justifyContent: "center", background: "rgba(139,92,246,0.14)", color: "#8B5CF6", flexShrink: 0 }}>
          <Sparkles size={15} />
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 13, fontWeight: 700, color: "var(--color-text-primary)" }}>{t("asstTitle")}</div>
          <div style={{ fontSize: 11, color: "var(--color-text-tertiary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={`${provider} · ${model}`}>
            {status.configured ? `${provider} · ${model}` : t("asstNotConnected")}
          </div>
        </div>
        {usable && (
          <>
            <IconButton title={t("asstHistory")} onClick={onToggleHistory} icon={<History size={15} />} testId="asst-history" />
            <IconButton title={t("asstNewChat")} onClick={onNewChat} icon={<Plus size={15} />} testId="asst-new-chat" />
          </>
        )}
        <IconButton title={t("asstClose")} onClick={onClose} icon={<X size={15} />} testId="asst-close" />
      </div>

      {history && (
        <div data-testid="asst-history-list" style={{ maxHeight: 220, overflowY: "auto", padding: "6px 8px", borderBottom: "1px solid var(--color-border)", display: "flex", flexDirection: "column", gap: 2 }}>
          {history.length === 0 && <div style={{ ...TERTIARY, fontSize: 12, padding: "6px 8px" }}>{t("asstNoHistory")}</div>}
          {history.map(c => (
            <div key={c.id} style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 12 }}>
              <button
                type="button" onClick={() => onOpenChat(c.id)} title={c.title}
                style={{ flex: 1, minWidth: 0, textAlign: "left", border: "none", background: "transparent", padding: "6px 8px", borderRadius: 6, cursor: "pointer", color: state?.chatId === c.id ? "var(--color-accent-blue)" : "var(--color-text-primary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
              >
                {c.title}
              </button>
              <IconButton title={t("asstDeleteChat")} onClick={() => onDeleteChat(c.id)} icon={<Trash2 size={13} />} testId="asst-delete-chat" />
            </div>
          ))}
        </div>
      )}

      {/* body */}
      <div
        ref={scrollRef} data-testid="asst-scroll"
        onScroll={e => { const el = e.currentTarget; atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80; }}
        style={{ flex: 1, overflowY: "auto", padding: 12, display: "flex", flexDirection: "column", gap: 10, fontSize: 13, color: "var(--color-text-primary)" }}>
        {!status.ready && (
          <div style={{ ...SOFT, padding: 12, display: "flex", flexDirection: "column", gap: 6 }} data-testid="asst-db">
            <div style={{ fontWeight: 600 }}>{t("asstDbTitle")}</div>
            <div style={MUTED}>{t("asstDbText")}</div>
            <code style={{ alignSelf: "flex-start", fontSize: 11.5, padding: "3px 8px", borderRadius: 6, background: "var(--color-bg)", border: "1px solid var(--color-border)" }}>npx prisma db push</code>
          </div>
        )}
        {!status.configured && (
          <div style={{ ...SOFT, padding: 12, display: "flex", flexDirection: "column", gap: 8 }} data-testid="asst-onboarding">
            <div style={{ fontWeight: 600 }}>{t("asstNotConfiguredTitle")}</div>
            <div style={MUTED}>{t("asstNotConfiguredText")}</div>
            <button
              type="button" onClick={() => router.push("/settings?tab=ai")} data-testid="asst-open-settings"
              style={{ alignSelf: "flex-start", display: "flex", alignItems: "center", gap: 6, padding: "6px 12px", borderRadius: 8, border: "1px solid var(--color-border)", background: "var(--color-bg)", color: "var(--color-accent-blue)", fontSize: 12, fontWeight: 600, cursor: "pointer" }}
            >
              <Settings size={13} /> {t("asstOpenSettings")}
            </button>
          </div>
        )}
        {showGreeting && greeting === undefined && (
          <div style={{ display: "flex", alignItems: "center", gap: 6, ...TERTIARY, fontSize: 12 }}>
            <Loader2 size={13} className="spin" /> {t("asstLoading")}
          </div>
        )}
        {showGreeting && greeting && <GreetingCard greeting={greeting} lang={language} chips={chips} busy={busy} onSend={onSend} t={t} />}

        {messages.map((m, i) => {
          if (m.type === "user") {
            return (
              <div key={i} style={{ display: "flex", justifyContent: "flex-end" }}>
                <div data-testid="asst-user-msg" style={{ maxWidth: "88%", whiteSpace: "pre-wrap", overflowWrap: "anywhere", padding: "7px 11px", borderRadius: "14px 14px 4px 14px", background: "var(--color-accent-blue)", color: "var(--color-on-accent)" }}>
                  {m.text}
                </div>
              </div>
            );
          }
          if (m.type === "assistant") {
            return (
              <div key={i} data-testid="asst-assistant-msg" style={{ ...SOFT, padding: "8px 11px", maxWidth: "96%", alignSelf: "flex-start" }}>
                <AssistantMarkdown text={m.text} />
              </div>
            );
          }
          if (m.type === "notice") {
            return <div key={i} style={{ ...TERTIARY, fontSize: 12 }} data-testid="asst-notice">{t("asstStepLimit")}</div>;
          }
          return <ToolLine key={i} name={m.name} status={m.status} t={t} />;
        })}

        {pending.length > 0 && <ConfirmBlock key={pendingIds} pending={pending} busy={busy} onConfirm={onConfirm} t={t} />}

        {busy && (
          <div style={{ display: "flex", alignItems: "center", gap: 6, ...MUTED }} data-testid="asst-thinking">
            <Loader2 size={13} className="spin" />
            <span style={{ flex: 1 }}>{t("asstThinking")}</span>
            <button type="button" onClick={onStop} data-testid="asst-stop" style={{ display: "flex", alignItems: "center", gap: 4, border: "1px solid var(--color-border)", background: "var(--color-card)", color: "var(--color-text-primary)", borderRadius: 8, padding: "3px 8px", fontSize: 11.5, cursor: "pointer" }}>
              <Square size={10} /> {t("asstStop")}
            </button>
          </div>
        )}
        {paused && !busy && !error && (
          <div data-testid="asst-paused" style={{ display: "flex", alignItems: "center", gap: 8, ...MUTED, fontSize: 12 }}>
            <span style={{ flex: 1 }}>{t("asstPaused")}</span>
            <button type="button" onClick={onContinue} style={{ border: "1px solid var(--color-border)", background: "var(--color-card)", color: "var(--color-accent-blue)", borderRadius: 8, padding: "3px 10px", fontSize: 11.5, cursor: "pointer" }}>
              {t("asstContinue")}
            </button>
          </div>
        )}
        {refreshHint && !busy && !pending.length && (
          <div style={{ ...TERTIARY, fontSize: 12 }} data-testid="asst-refresh-hint">{t("asstDoneRefresh")}</div>
        )}
        {error && !busy && (
          <div data-testid="asst-error" style={{ border: "1px solid var(--color-danger)", borderRadius: 12, padding: "8px 10px", fontSize: 12, display: "flex", flexDirection: "column", gap: 6, overflowWrap: "anywhere" }}>
            <div>{t("asstErrorPrefix")} {error}</div>
            {state && (
              <button type="button" onClick={onRetry} data-testid="asst-retry" style={{ alignSelf: "flex-start", border: "1px solid var(--color-border)", background: "var(--color-card)", color: "var(--color-accent-blue)", borderRadius: 8, padding: "3px 10px", fontSize: 11.5, cursor: "pointer" }}>
                {t("asstRetry")}
              </button>
            )}
          </div>
        )}
      </div>

      {/* input */}
      {usable && (
        <div style={{ display: "flex", alignItems: "flex-end", gap: 8, padding: "10px 10px 10px 12px", borderTop: "1px solid var(--color-border)" }}>
          <textarea
            ref={inputRef} rows={1} value={input} data-testid="asst-input" placeholder={t("asstPlaceholder")}
            onChange={e => { setInput(e.target.value); e.target.style.height = "auto"; e.target.style.height = `${Math.min(120, e.target.scrollHeight)}px`; }}
            onKeyDown={e => {
              // isComposing: Enter that confirms an IME candidate (Chinese, Japanese) is not "send".
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); }
            }}
            style={{ flex: 1, resize: "none", padding: "8px 10px", borderRadius: 10, border: "1px solid var(--color-border)", background: "var(--color-bg)", color: "var(--color-text-primary)", fontSize: 13, fontFamily: "inherit", minHeight: 36, maxHeight: 120 }}
          />
          <button
            type="button" onClick={submit} disabled={busy || !input.trim()} title={t("asstSend")} aria-label={t("asstSend")} data-testid="asst-send"
            style={{ width: 36, height: 36, borderRadius: 10, border: "none", background: "var(--color-accent-blue)", color: "var(--color-on-accent)", display: "flex", alignItems: "center", justifyContent: "center", cursor: busy || !input.trim() ? "default" : "pointer", opacity: busy || !input.trim() ? 0.6 : 1, flexShrink: 0 }}
          >
            <Send size={15} />
          </button>
        </div>
      )}
    </div>
  );
}
