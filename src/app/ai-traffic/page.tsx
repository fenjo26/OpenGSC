"use client";

// Portfolio-wide generative AI performance (AI Overviews / AI Mode) — every site's AI clicks
// and impressions, top pages, countries, devices, and the accounts' creator profiles.

import { Bot } from "lucide-react";
import AiTraffic from "@/components/AiTraffic";
import { useLanguage } from "@/lib/i18n/LanguageProvider";

export default function AiTrafficPage() {
  const { t } = useLanguage();
  return (
    <div className="main-content" style={{ gap: "8px" }}>
      <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "4px" }}>
        <Bot size={22} style={{ color: "#A855F7" }} />
        <h1 style={{ fontSize: "22px", fontWeight: 700, color: "var(--color-text-primary)", letterSpacing: "-0.02em", margin: 0 }}>{t("menuAiTraffic")}</h1>
      </div>
      <div style={{ fontSize: "13px", color: "var(--color-text-secondary)", marginBottom: "8px" }}>{t("aitPageSub")}</div>
      <AiTraffic siteDbId="all" />
    </div>
  );
}
