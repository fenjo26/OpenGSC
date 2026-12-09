"use client";
// A page's own way into the assistant: "ask about this". It opens the chat with a prepared
// question, so a page that has just shown somebody a number can offer the next step without
// them having to phrase it.
//
// Renders nothing until it knows the assistant is there for this person — a button that opened
// nothing would be worse than no button.

import { useEffect, useState, type CSSProperties } from "react";
import { Sparkles } from "lucide-react";
import { useLanguage } from "@/lib/i18n/LanguageProvider";
import { tr } from "./assistantI18n";

export default function AssistantAskButton({ promptKey, labelKey, style }: { promptKey: string; labelKey: string; style?: CSSProperties }) {
  const { t } = useLanguage();
  const [available, setAvailable] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/assistant?action=status", { cache: "no-store" })
      .then(r => (r.ok ? r.json() : null))
      .then(d => { if (!cancelled) setAvailable(!!(d?.enabled && d?.allowed && d?.configured && d?.ready)); })
      .catch(() => { /* not available */ });
    return () => { cancelled = true; };
  }, []);

  if (!available) return null;
  return (
    <button
      type="button" data-testid="asst-ask" style={style}
      onClick={() => window.dispatchEvent(new CustomEvent("opengsc:assistant-ask", { detail: { prompt: tr(t, promptKey) } }))}
    >
      <Sparkles size={12} /> {tr(t, labelKey)}
    </button>
  );
}
