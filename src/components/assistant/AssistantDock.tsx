"use client";
// The assistant's button and the conversation behind it.
//
// The button is the part people live with on every page, so it is built to stay out of the way:
// it can be dragged anywhere and snaps to the nearer edge, and it can be tucked behind that edge
// leaving a tab that slides out on hover. Where it sits is remembered in this browser.
//
// The conversation is a loop the browser drives: one request is one model turn, and while the
// server answers "continue" the next turn is asked for. That keeps every request short enough
// for a web server's timeout and lets the window show each tool call as it happens. "Stop" ends
// the loop after the turn in flight; every turn is saved as it happens, so nothing is lost.

import React, { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { usePathname } from "next/navigation";
import { ChevronLeft, ChevronRight, Sparkles, X } from "lucide-react";
import type { AssistantState } from "@/lib/assistant/agent";
import type { AssistantStatus } from "@/lib/assistant/service";
import type { Greeting } from "@/lib/assistant/greeting";
import { pageChip, pageRefFromPath } from "@/lib/assistant/assistantMap";
import { useLanguage } from "@/lib/i18n/LanguageProvider";
import {
  BTN, BOX_WIDTH, CHAT_KEY, DOCK_KEY, DRAG_THRESHOLD, EDGE, HOT_ZONE, clampBottom, panelBox, readDock, snapSide, tuckShift,
  type Dock,
} from "./dockGeometry";
import { formatNumber, tr } from "./assistantI18n";
import AssistantPanel, { type Chip } from "./AssistantPanel";

const API = "/api/assistant";
/** Turns the browser will ask for on one user message, on top of the first. The server caps its own. */
const MAX_CLIENT_STEPS = 24;

type TurnReply = AssistantState & { error?: string; message?: string };

const post = (body: Record<string, unknown>) =>
  fetch(API, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

/** The tab of the page the address bar shows (a site's page keeps its tab in ?tab=). */
const currentTab = (): string | null => (typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("tab"));

export default function AssistantDock() {
  const [status, setStatus] = useState<AssistantStatus | null>(null);

  // Ask once whether this person gets a button at all. Nothing renders until the answer is in, so
  // a member without the capability, or an instance with the assistant off, never sees a button
  // that then disappears.
  useEffect(() => {
    let cancelled = false;
    fetch(`${API}?action=status`, { cache: "no-store" })
      .then(r => (r.ok ? r.json() : null))
      .then(d => { if (!cancelled && d && typeof d === "object") setStatus(d); })
      .catch(() => { /* no answer — no button; the next page load asks again */ });
    return () => { cancelled = true; };
  }, []);

  if (!status || !status.enabled || !status.allowed) return null;
  return <DockBody initialStatus={status} />;
}

function DockBody({ initialStatus }: { initialStatus: AssistantStatus }) {
  const { t, language } = useLanguage();
  const pathname = usePathname();
  const [status, setStatus] = useState(initialStatus);
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<AssistantState | null>(null);
  const [greeting, setGreeting] = useState<Greeting | null | undefined>(undefined);
  const [history, setHistory] = useState<{ id: string; title: string }[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [paused, setPaused] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refreshHint, setRefreshHint] = useState(false);
  const [input, setInput] = useState("");
  const [dock, setDock] = useState<Dock | null>(null);
  const [viewport, setViewport] = useState({ width: 1280, height: 800 });
  const [drag, setDrag] = useState<{ x: number; y: number } | null>(null);
  const [hover, setHover] = useState(false);

  const chatId = useRef<string | null>(null);
  const stopRef = useRef(false);
  const dragRef = useRef<{ sx: number; sy: number; moved: boolean } | null>(null);
  const canHover = typeof window !== "undefined" && !!window.matchMedia && window.matchMedia("(hover: hover)").matches;

  // ── where the button is ──
  useEffect(() => {
    const measure = () => setViewport({ width: window.innerWidth, height: window.innerHeight });
    measure();
    setDock(readDock({ width: window.innerWidth, height: window.innerHeight }));
    const onResize = () => {
      measure();
      setDock(d => (d ? { ...d, bottom: clampBottom(d.bottom, window.innerHeight) } : d));
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const saveDock = useCallback((next: Dock) => {
    setDock(next);
    try { window.localStorage.setItem(DOCK_KEY, JSON.stringify(next)); } catch { /* private mode */ }
  }, []);

  const remember = useCallback((id: string | null) => {
    chatId.current = id;
    try {
      if (id) window.localStorage.setItem(CHAT_KEY, id);
      else window.localStorage.removeItem(CHAT_KEY);
    } catch { /* private mode */ }
  }, []);

  // ── the server's words for a failure, in the user's language where the cause is known ──
  const errorText = useCallback((data: { error?: string; message?: string } | null, httpStatus: number): string => {
    const code = data?.error ?? "";
    const known: Record<string, string> = {
      busy: t("asstErrorBusy"), not_configured: t("asstNotConfiguredText"), db_update_needed: t("asstDbText"),
      forbidden: t("asstErrorForbidden"), network: t("asstErrorNetwork"), empty_message: t("asstErrorEmpty"),
    };
    if (known[code]) return known[code];
    return data?.message || (httpStatus >= 500 ? t("asstErrorNetwork") : code || String(httpStatus));
  }, [t]);

  // ── one server turn after another ──
  const run = useCallback(async (first: () => Promise<Response>): Promise<AssistantState | null> => {
    setBusy(true);
    setError(null);
    setPaused(false);
    stopRef.current = false;
    let last: AssistantState | null = null;
    try {
      let res = await first();
      for (let i = 0; i <= MAX_CLIENT_STEPS; i++) {
        let data: TurnReply | null;
        try { data = (await res.json()) as TurnReply | null; } catch { data = null; }
        if (!res.ok || !data || typeof data.chatId !== "string") { setError(errorText(data, res.status)); break; }
        last = data;
        setState(data);
        remember(data.chatId);
        // "error" is a turn that came back with the provider's complaint rather than an answer.
        if (data.status === "error") { setError(data.error || t("asstErrorNetwork")); break; }
        if (data.status !== "continue") break;
        if (stopRef.current) { setPaused(true); break; }
        res = await post({ action: "step", chat_id: data.chatId });
      }
      // The loop's own end, with the server still asking for another turn: say so, with a way on.
      if (last && last.status === "continue") setPaused(true);
    } catch {
      setError(t("asstErrorNetwork"));
    } finally {
      setBusy(false);
    }
    return last;
  }, [errorText, remember, t]);

  const loadGreeting = useCallback(() => {
    setGreeting(undefined);
    fetch(`${API}?action=greeting`, { cache: "no-store" })
      .then(r => (r.ok ? r.json() : null))
      .then(d => setGreeting(d ?? null))
      .catch(() => setGreeting(null));
  }, []);

  const loadChat = useCallback(async (id: string) => {
    try {
      const res = await fetch(`${API}?action=chat&chat_id=${encodeURIComponent(id)}`, { cache: "no-store" });
      const data = res.ok ? await res.json() : null;
      if (data && typeof data.chatId === "string") {
        setState(data);
        remember(id);
        setError(null);
        setRefreshHint(false);
        setPaused(false);
      } else {
        remember(null);
      }
    } catch { /* stays where it was */ }
  }, [remember]);

  const newChat = useCallback(() => {
    remember(null);
    setState(null);
    setError(null);
    setRefreshHint(false);
    setPaused(false);
    setHistory(null);
    setInput("");
    loadGreeting();
  }, [loadGreeting, remember]);

  const send = useCallback(async (raw: string) => {
    const msg = raw.trim();
    if (!msg || busy) return;
    setInput("");
    setRefreshHint(false);
    setError(null);
    // The message appears at once; the server's first turn replaces this optimistic copy.
    setState(s => ({
      chatId: s?.chatId ?? "", title: s?.title ?? msg.slice(0, 80), status: "done", pending: [],
      messages: [...(s?.messages ?? []), { type: "user" as const, text: msg }],
    }));
    // Where the user is standing right now, not where the window was opened.
    await run(() => post({ action: "send", chat_id: chatId.current, message: msg, lang: language, page: pageRefFromPath(window.location.pathname, currentTab()) }));
  }, [busy, language, run]);

  const sendRef = useRef(send);
  useEffect(() => { sendRef.current = send; }, [send]);

  const continueRun = useCallback(() => {
    if (chatId.current) void run(() => post({ action: "step", chat_id: chatId.current }));
  }, [run]);

  // What is on screen right now — read by callbacks that must not close over a stale render.
  const stateRef = useRef(state);
  useEffect(() => { stateRef.current = state; }, [state]);

  const confirm = useCallback(async (approve: boolean, skip: string[]) => {
    if (!chatId.current) return;
    setRefreshHint(false);
    const held = stateRef.current?.status === "confirm" ? stateRef.current.pending.length : 0;
    const result = await run(() => post({ action: "confirm", chat_id: chatId.current, approve, skip }));
    // Something changed only if at least one held action actually ran to the end of its run.
    if (approve && skip.length < held && result && result.status === "done") setRefreshHint(true);
  }, [run]);

  const toggleHistory = useCallback(() => {
    if (history) { setHistory(null); return; }
    fetch(`${API}?action=chats`, { cache: "no-store" })
      .then(r => (r.ok ? r.json() : []))
      .then(d => setHistory(Array.isArray(d) ? d : []))
      .catch(() => setHistory([]));
  }, [history]);

  const deleteChat = useCallback(async (id: string) => {
    try { await post({ action: "delete", chat_id: id }); } catch { /* ignore */ }
    setHistory(h => (h ?? []).filter(c => c.id !== id));
    if (id === chatId.current) newChat();
  }, [newChat]);

  // ── opening ──
  const onOpen = useCallback(() => {
    setOpen(true);
    setHistory(null);
    // Settings may have changed since the page loaded: re-read what the assistant runs on.
    fetch(`${API}?action=status`, { cache: "no-store" }).then(r => (r.ok ? r.json() : null)).then(d => { if (d) setStatus(d); }).catch(() => {});
    // The greeting is the empty chat's opening card; a chat with messages has no room for it.
    if (!stateRef.current?.messages.length) loadGreeting();
    let stored: string | null = null;
    try { stored = window.localStorage.getItem(CHAT_KEY); } catch { stored = null; }
    if (stored && !chatId.current) void loadChat(stored);
  }, [loadChat, loadGreeting]);

  const toggleOpen = useCallback(() => {
    if (open) setOpen(false);
    else onOpen();
  }, [onOpen, open]);

  // Escape closes. Any page can open the chat with a question of its own:
  //   window.dispatchEvent(new CustomEvent("opengsc:assistant-ask", { detail: { prompt } }))
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
  useEffect(() => {
    const onAsk = (e: Event) => {
      const prompt = String((e as CustomEvent<{ prompt?: string }>).detail?.prompt ?? "");
      setOpen(true);
      // The window has to mount its input before there is a conversation to append to.
      if (prompt) window.setTimeout(() => { void sendRef.current(prompt); }, 150);
    };
    window.addEventListener("opengsc:assistant-ask", onAsk);
    return () => window.removeEventListener("opengsc:assistant-ask", onAsk);
  }, []);

  // ── dragging the button ──
  // A press that moves less than a few pixels is a click; past that it is a drag that follows the
  // pointer and, on release, snaps to the nearer edge.
  const onPointerDown = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    dragRef.current = { sx: e.clientX, sy: e.clientY, moved: false };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const d = dragRef.current;
    if (!d) return;
    if (!d.moved && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) < DRAG_THRESHOLD) return;
    d.moved = true;
    setDrag({ x: e.clientX, y: e.clientY });
  };
  const onPointerUp = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const d = dragRef.current;
    dragRef.current = null;
    if (!d) return;
    if (!d.moved) { toggleOpen(); return; }
    setDrag(null);
    saveDock({
      side: snapSide(e.clientX, window.innerWidth),
      bottom: clampBottom(window.innerHeight - e.clientY - BTN / 2, window.innerHeight),
      hidden: false,
    });
  };
  const onPointerCancel = () => { dragRef.current = null; setDrag(null); };

  // ── what to offer ──
  // The open page's own suggestion first, then the portfolio's, then the site that is falling.
  const chips = useMemo<Chip[]>(() => {
    const out: Chip[] = [];
    const chip = pageChip(pageRefFromPath(pathname ?? "/", currentTab()));
    if (chip) out.push({ label: tr(t, chip.labelKey), prompt: tr(t, chip.promptKey) });
    out.push({ label: t("asstChipReport"), prompt: t("asstPromptReport") });
    out.push({ label: t("asstChipAttention"), prompt: t("asstPromptAttention") });
    const dropper = greeting?.dropper ?? null;
    if (dropper) {
      out.splice(1, 0, { label: tr(t, "asstChipDropper", { site: dropper.host }), prompt: tr(t, "asstPromptDropper", { site: dropper.host }) });
    }
    return out;
  }, [t, greeting, pathname]);

  if (!dock) return null;

  const box = panelBox(dock, viewport);
  const panelStyle: CSSProperties = { [box.side]: EDGE, bottom: box.bottom, width: box.width, height: box.height };

  // Hidden: tucked behind the edge, a thin tab stays; hover peeks it out.
  const tucked = dock.hidden && !open && !hover && !drag;
  // The button lives in a box that stays put and slides inside it (dockGeometry.ts). The box
  // passes clicks through except for its hot zone — the strip at the screen edge — which brings
  // a tucked button out and stays live while it is out, so the gap between the button and the
  // edge does not count as "left for the page". Enter and Space on the focused button arrive as
  // a click with no pointer behind it (detail 0); a pointer's own click is handled by its
  // pointerup and arrives with detail >= 1.
  const right = dock.side === "right";
  const boxStyle: CSSProperties = drag
    ? { left: drag.x - BTN / 2, top: drag.y - BTN / 2, width: BTN, height: BTN }
    : right
      ? { right: 0, bottom: dock.bottom, width: BOX_WIDTH, height: BTN }
      : { left: 0, bottom: dock.bottom, width: BOX_WIDTH, height: BTN };
  const sliderStyle: CSSProperties = drag
    ? { left: 0, transform: "none", transition: "none" }
    : {
      ...(right ? { left: 0 } : { right: 0 }),
      transform: `translateX(${tucked ? tuckShift(dock.side) : 0}px)`,
      transition: "transform .2s ease, opacity .2s ease",
      opacity: tucked ? 0.55 : 1,
    };
  const HideIcon = right
    ? (dock.hidden ? <ChevronLeft size={14} /> : <ChevronRight size={14} />)
    : (dock.hidden ? <ChevronRight size={14} /> : <ChevronLeft size={14} />);
  const nf = (n: number) => formatNumber(n, language);
  const pending = state?.status === "confirm" ? state.pending.length : 0;

  return (
    <>
      <div
        data-testid="asst-dock"
        onMouseEnter={() => setHover(true)}
        onMouseLeave={() => setHover(false)}
        style={{ position: "fixed", zIndex: 45, pointerEvents: "none", ...boxStyle }}
      >
        <div
          style={{
            position: "absolute", top: 0, bottom: 0, width: HOT_ZONE,
            ...(right ? { right: 0 } : { left: 0 }),
            pointerEvents: !drag && (tucked || hover) ? "auto" : "none",
          }}
        />
        <div style={{ position: "absolute", top: 0, bottom: 0, width: BTN, ...sliderStyle }}>
          <button
            type="button"
            onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerCancel}
            onClick={e => { if (e.detail === 0) toggleOpen(); }}
            title={t("asstButtonHint")} aria-label={t("asstButton")} aria-expanded={open} data-testid="asst-button"
            style={{ width: "100%", height: "100%", borderRadius: "50%", border: "none", background: "var(--color-accent-blue)", color: "var(--color-on-accent)", display: "flex", alignItems: "center", justifyContent: "center", cursor: drag ? "grabbing" : "pointer", boxShadow: "0 6px 20px rgba(0,0,0,0.28)", userSelect: "none", pointerEvents: "auto", touchAction: "none", position: "relative" }}
          >
            {open ? <X size={22} /> : <Sparkles size={22} />}
            {!open && pending > 0 && (
              <span
                data-testid="asst-badge"
                title={tr(t, "asstConfirmTitle", { n: nf(pending) })}
                style={{ position: "absolute", top: -2, right: -2, minWidth: 18, height: 18, padding: "0 5px", borderRadius: 9, background: "var(--color-accent-orange)", color: "#fff", fontSize: 10.5, fontWeight: 700, display: "flex", alignItems: "center", justifyContent: "center", border: "2px solid var(--color-card)" }}
              >
                {nf(pending)}
              </span>
            )}
          </button>
          {!open && !drag && (hover || !canHover) && (
            <button
              type="button" onClick={() => { saveDock({ ...dock, hidden: !dock.hidden }); setHover(false); }}
              title={dock.hidden ? t("asstUnhide") : t("asstHide")} aria-label={dock.hidden ? t("asstUnhide") : t("asstHide")} data-testid="asst-hide-toggle"
              style={{ position: "absolute", top: -6, ...(right ? { left: -6 } : { right: -6 }), width: 22, height: 22, borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center", background: "var(--color-card)", color: "var(--color-text-secondary)", border: "1px solid var(--color-border)", cursor: "pointer", padding: 0, opacity: canHover ? 1 : 0.85, pointerEvents: "auto" }}
            >
              {HideIcon}
            </button>
          )}
        </div>
      </div>

      {open && (
        <AssistantPanel
          status={status} state={state} greeting={greeting} chips={chips} history={history} box={panelStyle}
          busy={busy} paused={paused} error={error} input={input} setInput={setInput}
          onSend={send} onRetry={continueRun} onContinue={continueRun} onStop={() => { stopRef.current = true; }}
          onConfirm={confirm} onNewChat={newChat} onToggleHistory={toggleHistory}
          onOpenChat={id => { setHistory(null); void loadChat(id); }} onDeleteChat={deleteChat}
          onClose={() => setOpen(false)} refreshHint={refreshHint}
        />
      )}
    </>
  );
}
