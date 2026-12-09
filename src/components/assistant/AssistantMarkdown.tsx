"use client";
// The model's answer rendered: the blocks and tokens assistantMarkdown.ts reads out of it.

import type { ReactNode } from "react";
import { inlineTokens, parseMarkdown, type InlineToken } from "./markdownParse";

function Inline({ tokens }: { tokens: InlineToken[] }): ReactNode {
  return (
    <>
      {tokens.map((tok, i) => {
        if (tok.type === "strong") return <strong key={i}>{tok.text}</strong>;
        if (tok.type === "code") {
          return (
            <code key={i} style={{ fontSize: "0.9em", padding: "0 3px", borderRadius: 4, background: "var(--color-bg-secondary)" }}>
              {tok.text}
            </code>
          );
        }
        if (tok.type === "link") {
          // The parser only lets http(s) URLs through; the tab is new and takes no referrer.
          return (
            <a key={i} href={tok.href} target="_blank" rel="noopener noreferrer nofollow" style={{ color: "var(--color-accent-blue)", textDecoration: "underline" }}>
              {tok.label}
            </a>
          );
        }
        return tok.text;
      })}
    </>
  );
}

const text = (s: string): ReactNode => <Inline tokens={inlineTokens(s)} />;

export default function AssistantMarkdown({ text: answer }: { text: string }) {
  const cell = { padding: "4px 8px", borderBottom: "1px solid var(--color-border)", textAlign: "left" as const, whiteSpace: "normal" as const };
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      {parseMarkdown(answer).map((b, i) => {
        if (b.kind === "list") {
          const Tag = b.ordered ? "ol" : "ul";
          return (
            <Tag key={i} style={{ margin: 0, paddingLeft: 18 }}>
              {b.items.map((item, j) => <li key={j}>{text(item)}</li>)}
            </Tag>
          );
        }
        if (b.kind === "table") {
          const cols = Math.max(b.head.length, ...b.rows.map(r => r.length));
          return (
            <div key={i} style={{ overflowX: "auto", borderRadius: 8, border: "1px solid var(--color-border)" }}>
              <table style={{ borderCollapse: "collapse", width: "100%", fontSize: "12px" }}>
                <thead>
                  <tr style={{ background: "var(--color-bg-secondary)" }}>
                    {Array.from({ length: cols }, (_, c) => <th key={c} style={{ ...cell, fontWeight: 600 }}>{text(b.head[c] ?? "")}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {b.rows.map((r, ri) => (
                    <tr key={ri}>
                      {Array.from({ length: cols }, (_, c) => <td key={c} style={cell}>{text(r[c] ?? "")}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }
        return <div key={i} style={{ overflowWrap: "anywhere" }}>{text(b.text)}</div>;
      })}
    </div>
  );
}
