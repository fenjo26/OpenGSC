"use client";

// Portfolio view of domain chains — every chain of moves on one page (src/lib/chains).

import { ArrowLeftRight } from "lucide-react";
import ChainsPage from "@/components/chains/ChainsPage";
import { useLanguage } from "@/lib/i18n/LanguageProvider";

export default function ChainsRoute() {
  const { t } = useLanguage();
  return (
    <div className="main-content" style={{ gap: "8px" }}>
      <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "4px" }}>
        <ArrowLeftRight size={22} style={{ color: "var(--color-accent-blue)" }} />
        <h1 style={{ fontSize: "22px", fontWeight: 700, color: "var(--color-text-primary)", letterSpacing: "-0.02em", margin: 0 }}>{t("chainsNavTitle")}</h1>
      </div>
      <div style={{ fontSize: "13px", color: "var(--color-text-secondary)", marginBottom: "8px" }}>{t("chainsPageSub")}</div>
      <ChainsPage />
    </div>
  );
}
