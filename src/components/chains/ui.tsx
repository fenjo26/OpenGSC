"use client";

// Small pieces shared by the /chains components: types of the API answer, host labels, number
// and delta formatting, and the KPI tile.

import type { ReactNode } from "react";
import type { ChainsOverview, ChainScope, Metrics } from "@/lib/chains/store";
import { siteHost } from "@/lib/siteMoves/chain";

export type ChainsData = (ChainsOverview & { scope?: ChainScope | null; scopeError?: "not_found" }) | { needsDbPush: true };
export type { ChainsOverview, ChainScope, Metrics };

export const hostOf = (url: string) => siteHost(url) ?? url;

export const fmt = (n: number | null | undefined) => (n == null ? "—" : n.toLocaleString());

/** Δ% with a sign and a word-free colour cue; null is a dash, never 0. */
export function Delta({ v }: { v: number | null }) {
  if (v == null) return <span style={{ color: "var(--color-text-secondary)" }}>—</span>;
  const color = v > 0 ? "#10B981" : v < 0 ? "#EF4444" : "var(--color-text-secondary)";
  return <span style={{ color, fontWeight: 600 }}>{v > 0 ? "+" : ""}{v}%</span>;
}

export function Kpi({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div style={{ flex: "1 1 140px", minWidth: 0, padding: "10px 12px", borderRadius: "10px", border: "1px solid var(--color-border)", background: "var(--color-card)" }}>
      <div style={{ fontSize: "11px", color: "var(--color-text-secondary)", marginBottom: 4 }}>{label}</div>
      <div style={{ fontSize: "20px", fontWeight: 700, color: "var(--color-text-primary)" }}>{value}</div>
      {sub != null && <div style={{ fontSize: "11px", color: "var(--color-text-secondary)", marginTop: 2 }}>{sub}</div>}
    </div>
  );
}

export const th: React.CSSProperties = { textAlign: "left", padding: "8px 10px", fontSize: "11px", fontWeight: 600, color: "var(--color-text-secondary)", borderBottom: "1px solid var(--color-border)", whiteSpace: "nowrap" };
export const td: React.CSSProperties = { padding: "8px 10px", fontSize: "13px", color: "var(--color-text-primary)", borderBottom: "1px solid var(--color-border)", whiteSpace: "nowrap" };
export const scroller: React.CSSProperties = { width: "100%", overflowX: "auto" };
export const card: React.CSSProperties = { padding: "16px" };
