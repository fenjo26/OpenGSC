// Pure data behind the assistant's tool routing — shared by the server (which picks the tools a
// model turn sees) and the browser (which offers the matching shortcuts). No imports on purpose:
// the browser bundle must not reach the MCP registry, which is server-only.
//
// Every tool name here must exist in src/lib/mcp/. toolPolicy.test.ts reads the registry's source
// and fails on a name that does not, so a renamed tool cannot leave a dangling reference behind.

/** The pages the browser may tell the server the user has open. Anything else is ignored. */
export const PAGE_KINDS = [
  "dashboard", "site", "striking", "cannibalization", "decay", "audits", "crawler", "drops", "pbn", "chains",
  "indexer", "magiclinks", "index-check", "publishing", "serpmon", "aparser", "reports", "leads", "digest",
  "seo-tools", "partners", "settings", "ai-traffic",
] as const;

/** Tabs of a site's page (src/app/site/[id]/page.tsx) that get a tool set of their own. */
export const SITE_TABS = [
  "dashboard", "positions", "aeo", "ai", "ga4", "indexing", "backlinks", "annotations", "optimize", "health",
  "audit", "ux", "settings",
] as const;

/** Where a path becomes a page reference: the first segment, with the site host kept for /site/. */
export function pageRefFromPath(pathname: string, tab: string | null): { kind: string; id?: string; tab?: string } | null {
  const segments = pathname.split("/").filter(Boolean);
  if (!segments.length) return { kind: "dashboard" };
  const [first, second] = segments;
  if (first === "site" && second) {
    return {
      kind: "site", id: second,
      ...(tab && (SITE_TABS as readonly string[]).includes(tab) ? { tab } : {}),
    };
  }
  if (first === "seo-tools") return { kind: "seo-tools" };
  return (PAGE_KINDS as readonly string[]).includes(first) ? { kind: first } : null;
}

/**
 * The two tools the model uses to reach the rest. They are the assistant's own — the registry
 * does not know them — and they are always in the list.
 */
export const META_TOOLS = ["search_tools", "load_tools"] as const;

/**
 * Always in the model's list: the portfolio-wide reads plus the two meta tools. Chosen to answer
 * "what happened / what needs attention" from the dashboard without a search round-trip.
 */
export const CORE_TOOLS = [
  "list_sites", "get_capabilities", "get_search_performance", "compare_periods", "get_alerts", "get_digests",
  "get_striking_distance", "get_content_decay", "get_rank_tracker", "get_aeo_visibility", "get_site_health",
  "get_indexing_status", "get_site_audit", "get_site_context", "get_generation_job",
] as const;

/**
 * Added on top of the core set for the page the user has open. `site:<tab>` for a site's page;
 * `site` is the fallback for a tab with no set of its own. Everything else is one search away.
 */
export const MODULE_TOOLS: Record<string, readonly string[]> = {
  "site:dashboard": ["query_gsc_live", "get_engine_performance", "get_content_groups", "get_competitor_gap", "get_geo_audits"],
  "site:positions": ["query_gsc_live", "get_geo_audits", "get_rank_tracker", "get_rank_history"],
  "site:aeo": ["get_aeo_visibility", "get_ai_share_of_voice", "get_geo_audits", "get_yandex_ai_answers", "get_ai_readiness"],
  "site:ai": ["get_ai_traffic", "get_aeo_visibility", "get_ai_share_of_voice", "get_search_performance"],
  "site:ga4": ["get_analytics", "get_clarity"],
  "site:indexing": ["get_indexing_status", "get_index_coverage", "inspect_url", "serp_index_check", "index_check_queue", "index_check_queue_status", "get_indexer_stats"],
  "site:backlinks": ["get_backlinks", "get_backlink_profile", "get_backlink_toxicity", "get_disavow_file", "get_domain_metrics", "get_domain_traffic", "get_link_mentions"],
  "site:annotations": ["query_gsc_live", "get_search_performance"],
  "site:optimize": [
    "get_optimization_brief", "get_content_decay", "get_ctr_benchmark", "get_keyword_demand", "analyze_originality",
    "check_plagiarism", "fit_meta", "start_rewrite_job", "start_generation_job", "get_generation_job", "get_generations",
    "research_keywords",
  ],
  "site:health": ["get_site_health", "get_uptime"],
  "site:audit": ["get_site_audit", "get_server_logs", "get_ai_readiness"],
  "site:ux": ["get_clarity", "get_analytics"],
  "site:settings": [
    "get_local_profile", "check_nap", "get_site_context", "update_site_context", "publish_list_connections",
    "publish_list_posts", "publish_post", "get_backlink_toxicity", "get_disavow_file",
  ],
  site: [
    "query_gsc_live", "get_analytics", "get_clarity", "get_index_coverage", "get_backlink_profile", "get_local_profile",
    "get_optimization_brief", "get_site_audit", "get_ai_share_of_voice",
  ],
  "ai-traffic": ["get_ai_traffic", "get_search_performance", "compare_periods", "get_ai_share_of_voice"],
  striking: ["get_keyword_metrics", "query_gsc_live", "get_optimization_brief"],
  cannibalization: ["get_search_performance", "query_gsc_live"],
  decay: ["get_optimization_brief", "get_keyword_demand", "get_ctr_benchmark", "query_gsc_live"],
  audits: ["get_site_audit", "get_server_logs", "get_ai_readiness", "get_uptime"],
  crawler: ["fetch_page_content", "get_site_audit", "analyze_originality", "analyze_text", "get_domain_traffic", "get_domain_metrics"],
  drops: [
    "drops_list", "drops_groups", "drops_ingest", "drops_prefilter", "drops_check", "drops_toxicity", "drops_enrich_wayback",
    "drops_enrich_dr", "drops_enrich_refdomains", "drops_enrich_tf", "drops_dr_history", "drops_history_ai", "drops_watch",
    "glue_plan", "glue_check", "pbn_prescan",
  ],
  pbn: ["pbn_prescan", "pbn_restore", "pbn_site", "pbn_export_zip", "pbn_campaign_apply"],
  chains: ["list_chains", "get_chain", "get_chain_traffic", "list_chain_switches"],
  indexer: ["get_indexer_stats", "indexer_redistribute_queue", "index_check_queue_status"],
  magiclinks: ["magiclinks_queue_donors", "get_backlinks", "get_indexer_stats", "index_check_queue_status", "index_check_queue"],
  "index-check": ["index_check_queue_status", "index_check_queue", "serp_index_check", "inspect_url", "get_indexing_status", "get_index_coverage"],
  publishing: ["publish_list_connections", "publish_list_posts", "publish_post", "get_generations", "get_generation_job"],
  serpmon: ["serpmon_projects", "serpmon_market", "serpmon_keyword_history", "serpmon_storms", "serpmon_domains", "serpmon_captures", "serpmon_run"],
  aparser: ["serpmon_projects", "serpmon_market", "serpmon_keyword_history", "serpmon_storms", "serpmon_domains", "serpmon_captures", "serpmon_run"],
  reports: ["list_reports", "get_analytics", "get_clarity"],
  leads: ["list_leads"],
  digest: ["get_digests", "get_alerts", "compare_periods", "get_search_performance"],
  "seo-tools": [
    "get_generations", "get_generation_job", "start_generation_job", "start_rewrite_job", "create_generation_batch",
    "get_batch_status", "batch_action", "get_optimization_brief", "analyze_text", "analyze_originality", "check_plagiarism",
    "fit_meta", "get_site_context", "update_site_context", "get_keyword_demand", "research_keywords", "get_keyword_metrics",
    "get_competitor_gap", "get_domain_metrics", "get_domain_traffic", "get_geo_audits",
    "local_grid_scans", "get_local_profile",
  ],
  // dashboard, partners and settings: the core set alone.
  dashboard: [],
  partners: [],
  settings: [],
};

/** The key into MODULE_TOOLS for an open page. */
export function moduleKey(page: { kind: string; tab?: string } | null): string {
  if (!page) return "";
  if (page.kind !== "site") return page.kind;
  const byTab = `site:${page.tab ?? ""}`;
  return page.tab && byTab in MODULE_TOOLS ? byTab : "site";
}

/**
 * The first shortcut follows the open page. Label and prompt are i18n keys; the prompt is sent
 * as the user's message, so it arrives in the user's own language.
 */
export const PAGE_CHIPS: Record<string, { labelKey: string; promptKey: string }> = {
  site: { labelKey: "asstChipSite", promptKey: "asstPromptSite" },
  "site:audit": { labelKey: "asstChipAudit", promptKey: "asstPromptAudit" },
  "site:backlinks": { labelKey: "asstChipBacklinks", promptKey: "asstPromptBacklinks" },
  "site:optimize": { labelKey: "asstChipOptimize", promptKey: "asstPromptOptimize" },
  "site:indexing": { labelKey: "asstChipIndexing", promptKey: "asstPromptIndexing" },
  "site:health": { labelKey: "asstChipHealth", promptKey: "asstPromptHealth" },
  "site:aeo": { labelKey: "asstChipAeo", promptKey: "asstPromptAeo" },
  "site:positions": { labelKey: "asstChipPositions", promptKey: "asstPromptPositions" },
  striking: { labelKey: "asstChipStriking", promptKey: "asstPromptStriking" },
  cannibalization: { labelKey: "asstChipCannibalization", promptKey: "asstPromptCannibalization" },
  decay: { labelKey: "asstChipDecay", promptKey: "asstPromptDecay" },
  drops: { labelKey: "asstChipDrops", promptKey: "asstPromptDrops" },
  pbn: { labelKey: "asstChipPbn", promptKey: "asstPromptPbn" },
  chains: { labelKey: "asstChipChains", promptKey: "asstPromptChains" },
  indexer: { labelKey: "asstChipIndexer", promptKey: "asstPromptIndexer" },
  "index-check": { labelKey: "asstChipIndexCheck", promptKey: "asstPromptIndexCheck" },
  publishing: { labelKey: "asstChipPublishing", promptKey: "asstPromptPublishing" },
  serpmon: { labelKey: "asstChipSerpmon", promptKey: "asstPromptSerpmon" },
  aparser: { labelKey: "asstChipSerpmon", promptKey: "asstPromptSerpmon" },
  reports: { labelKey: "asstChipReports", promptKey: "asstPromptReports" },
  leads: { labelKey: "asstChipLeads", promptKey: "asstPromptLeads" },
  digest: { labelKey: "asstChipDigest", promptKey: "asstPromptDigest" },
  "seo-tools": { labelKey: "asstChipSeoTools", promptKey: "asstPromptSeoTools" },
};

/** Which page chip the open page offers, or null when the page has none of its own. */
export function pageChip(page: { kind: string; tab?: string } | null): { labelKey: string; promptKey: string } | null {
  if (!page || page.kind !== "site") return (page && PAGE_CHIPS[page.kind]) || null;
  const byTab = `site:${page.tab ?? ""}`;
  return (page.tab && PAGE_CHIPS[byTab]) || PAGE_CHIPS.site;
}

/** i18n keys of every page chip — what the locale files must carry. */
export const PAGE_CHIP_KEYS: string[] = [...new Set(Object.values(PAGE_CHIPS).flatMap(c => [c.labelKey, c.promptKey]))];

const VERBS: [RegExp, string][] = [
  [/^search_tools$/, "asstToolSearch"], [/^load_tools$/, "asstToolLoad"],
  [/^(get|list)_/, "asstToolRead"], [/^fetch_/, "asstToolFetch"], [/^(analyze|analyse)_/, "asstToolAnalyze"],
  [/^(query|inspect|check|compare)_/, "asstToolCheck"], [/^publish_/, "asstToolPublish"],
  [/^(start|run|fire)_|_run$/, "asstToolStart"], [/^create_/, "asstToolCreate"], [/^update_/, "asstToolUpdate"],
  [/^save_/, "asstToolSave"], [/^delete_|_delete$/, "asstToolDelete"],
  [/^restore_|_restore$/, "asstToolRestore"], [/^export_|_export/, "asstToolExport"], [/^apply_|_apply$/, "asstToolApply"],
  [/^ingest_|_ingest$/, "asstToolImport"], [/^(watch|redistribute|queue)_|_queue_donors$/, "asstToolRun"],
  [/^batch_/, "asstToolRun"], [/^glue_/, "asstToolBuild"],
];

/**
 * A tool line in the chat, in the user's language as far as the verb goes: the i18n key of what
 * the tool does, and the part of its name that says what it does it to ("site_audit").
 */
export function toolLabel(name: string): { verbKey: string; object: string } {
  for (const [re, key] of VERBS) if (re.test(name)) return { verbKey: key, object: name.replace(/_/g, " ") };
  return { verbKey: "asstToolRead", object: name.replace(/_/g, " ") };
}

/** i18n keys of the tool verbs — what the locale files must carry. */
export const TOOL_VERB_KEYS: string[] = [...new Set(VERBS.map(([, key]) => key))];
