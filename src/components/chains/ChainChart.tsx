"use client";

// Stacked per-day chart shared by the chain views. Knows nothing about chains: it gets rows
// ({ date, <key>: number }), the keys to stack, and how to colour and label each one. The top
// edge of the stack is the total; the tooltip lists the series by value, skips zeros, and puts
// the total first.

import { ResponsiveContainer, AreaChart, Area, XAxis, YAxis, Tooltip, CartesianGrid, ReferenceLine } from "recharts";
import { useLanguage } from "@/lib/i18n/LanguageProvider";

type Row = Record<string, number | string>;

export default function ChainChart({ rows, keys, colorOf, labelOf, markers = [], height = 260 }: {
  rows: Row[];
  keys: string[];
  colorOf: (key: string) => string;
  labelOf: (key: string) => string;
  markers?: string[];
  height?: number;
}) {
  const { t } = useLanguage();
  // An empty ResponsiveContainer measures to a negative width and warns; render only with data.
  if (!rows.length || !keys.length) return null;
  return (
    <div style={{ width: "100%", height }}>
      {/* recharts 3 measures -1×-1 before layout and warns; seed the first render (as ContentDecayMap does). */}
      <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 600, height }}>
        <AreaChart data={rows} margin={{ top: 8, right: 6, left: -16, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border)" vertical={false} />
          <XAxis dataKey="date" tick={{ fontSize: 10, fill: "var(--color-text-secondary)" }} minTickGap={36} axisLine={false} tickLine={false} />
          <YAxis tick={{ fontSize: 10, fill: "var(--color-text-secondary)" }} axisLine={false} tickLine={false} width={44} allowDecimals={false} />
          <Tooltip
            content={({ active, payload, label }) => {
              if (!active || !payload?.length) return null;
              const items = payload
                .map(p => ({ key: String(p.dataKey), value: Number(p.value ?? 0) }))
                .filter(p => p.value > 0)
                .sort((a, b) => b.value - a.value);
              const total = items.reduce((a, p) => a + p.value, 0);
              return (
                <div style={{ background: "var(--color-card)", border: "1px solid var(--color-border)", borderRadius: "8px", fontSize: "12px", padding: "8px 10px", color: "var(--color-text-primary)", maxWidth: 280 }}>
                  <div style={{ fontWeight: 700, marginBottom: 4 }}>{String(label)} · {total.toLocaleString()}</div>
                  {items.map(p => (
                    <div key={p.key} style={{ display: "flex", alignItems: "center", gap: 6, padding: "1px 0" }}>
                      <span style={{ width: 8, height: 8, borderRadius: "50%", background: colorOf(p.key), flex: "0 0 auto" }} />
                      <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{labelOf(p.key)}</span>
                      <b style={{ marginLeft: "auto", paddingLeft: 10 }}>{p.value.toLocaleString()}</b>
                    </div>
                  ))}
                  {!items.length && <div style={{ color: "var(--color-text-secondary)" }}>{t("chainsNoData")}</div>}
                </div>
              );
            }}
          />
          {keys.map(k => (
            <Area key={k} type="monotone" dataKey={k} stackId="chain" stroke={colorOf(k)} fill={colorOf(k)} fillOpacity={0.35} strokeWidth={1.2} dot={false} isAnimationActive={false} />
          ))}
          {markers.map(d => <ReferenceLine key={d} x={d} stroke="#B91C1C" strokeDasharray="4 3" strokeWidth={1.2} />)}
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
