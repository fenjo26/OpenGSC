// What the confirmation card says about a held call: a few plain lines instead of the raw
// arguments the model sent. Pure — it reads the arguments and nothing else; a tool it does not
// know returns null and the card falls back to showing the arguments.
//
// Each description is one i18n key with `{placeholders}`; the card fills them in. Every count is
// taken from the arguments themselves, so the number the person approves is the number that runs.

import type { Json } from "@/lib/llmTools";

export interface CallDescription {
  /** i18n key of the sentence. */
  key: string;
  vars: Record<string, string | number>;
}

/** What a paid call spends, in the user's terms — one of three kinds, named on the card. */
export type CostKind = "ai" | "serp" | "metrics";

const count = (v: unknown): number => (Array.isArray(v) ? v.length : 0);
const str = (v: unknown): string => (typeof v === "string" || typeof v === "number" ? String(v) : "");
const clip = (s: string, max = 80): string => (s.length > max ? `${s.slice(0, max - 1)}…` : s);
/** A name in quotes, or nothing — so an absent name leaves no dangling quotation marks. */
const quoted = (s: string): string => (s ? `“${clip(s)}”` : "");
const firstItemTitle = (items: unknown): string => {
  const first = Array.isArray(items) ? items[0] : null;
  return first && typeof first === "object" ? str((first as Json).title) : "";
};
/** A count of items whether the model sent an array or a single value. */
const nOf = (...values: unknown[]): number => values.reduce<number>((n, v) => n + (Array.isArray(v) ? v.length : v !== undefined && v !== null && v !== "" ? 1 : 0), 0);

/** A term inside a sentence, in the user's language: the key is translated by whoever renders the card. */
export type Term = (key: string) => string;

const DESCRIPTIONS: Record<string, (a: Json, term: Term) => CallDescription | null> = {
  publish_post: a => ({
    key: "asstActPublishPost",
    vars: {
      n: nOf(a.connectionId, a.connectionIds, a.items),
      title: clip(str(a.title) || firstItemTitle(a.items) || str(a.historyId)),
    },
  }),
  start_generation_job: a => ({ key: "asstActStartJob", vars: { type: str(a.type), keyword: clip(str(a.keyword)) } }),
  start_rewrite_job: a => ({ key: "asstActRewrite", vars: { n: nOf(a.urls, a.text) } }),
  create_generation_batch: a => ({ key: "asstActBatch", vars: { name: clip(str(a.name)), n: Array.isArray(a.keywords) ? a.keywords.length : count(a.items) } }),
  research_keywords: a => ({ key: "asstActResearch", vars: { seed: clip(str(a.seed)), limit: Number(a.limit) || 150 } }),
  check_plagiarism: a => ({ key: "asstActPlagiarism", vars: { n: Math.min(10, Math.max(1, Number(a.maxFragments) || 10)) } }),
  serp_index_check: a => ({ key: "asstActIndexCheck", vars: { n: count(a.urls) } }),
  index_check_queue: a => ({ key: "asstActIndexQueue", vars: { n: count(a.urls) || count(a.sites) } }),
  drops_enrich_refdomains: (a, term) => ({ key: "asstActEnrich", vars: { n: count(a.domains), what: term("asstWhatRefdomains") } }),
  drops_enrich_tf: (a, term) => ({ key: "asstActEnrich", vars: { n: count(a.domains), what: term("asstWhatTrustFlow") } }),
  drops_dr_history: a => ({ key: "asstActDrHistory", vars: { domain: clip(str(a.domain)) } }),
  drops_history_ai: a => ({ key: "asstActDropsAi", vars: { n: count(a.domains) } }),
  local_grid_scan_run: a => {
    const n = Number(a.gridSize) || 5;
    return { key: "asstActGrid", vars: { n, q: n * n, keyword: clip(str(a.keyword)) } };
  },
  local_grid_preset_run: a => ({ key: "asstActGridPreset", vars: { id: clip(str(a.id)) } }),
  pbn_campaign_apply: a => ({ key: "asstActPbnApply", vars: { n: count(a.siteIds) } }),
  fit_meta: a => ({ key: "asstActFitMeta", vars: { n: count(a.items) } }),
  update_site_context: a => ({ key: "asstActContext", vars: { site: clip(str(a.site)), n: count(a.updates) } }),
  save_outreach_prospect: a => ({ key: "asstActProspectSave", vars: { domain: clip(str(a.domain) || str(a.sourceUrl)) } }),
  update_outreach_prospect: a => ({ key: "asstActProspectUpdate", vars: { id: clip(str(a.id)), stage: str(a.stage) } }),
  create_outreach_campaign: a => ({ key: "asstActCampaign", vars: { name: clip(str(a.name)) } }),
  drops_ingest: a => ({
    key: "asstActIngest",
    vars: { n: String(a.raw ?? "").split(/\r?\n/).filter(l => /[a-z0-9]/i.test(l) && l.includes(".")).length },
  }),
  drops_groups: a => ({ key: "asstActGroups", vars: { action: str(a.action), name: quoted(str(a.name)), n: count(a.ids) } }),
  drops_watch: a => ({ key: a.watch ? "asstActWatchOn" : "asstActWatchOff", vars: { n: count(a.domains) } }),
  local_grid_preset_create: a => ({ key: "asstActPresetSave", vars: { name: clip(str(a.name)), keyword: clip(str(a.keyword)) } }),
  local_grid_preset_delete: a => ({ key: "asstActPresetDelete", vars: { id: clip(str(a.id)) } }),
  batch_action: a => ({ key: "asstActBatchAction", vars: { action: str(a.action), target: a.batchId || a.id ? `— ${clip(str(a.batchId ?? a.id))}` : "" } }),
  pbn_restore: a => ({ key: "asstActRestore", vars: { domain: clip(str(a.domain)), snapshot: clip(str(a.snapshotTimestamp)) } }),
  pbn_export_zip: a => ({ key: "asstActExportZip", vars: { id: clip(str(a.siteId)) } }),
};

/**
 * The plain description of a held call, or null when the card should show the arguments instead.
 * `term` translates the keys of terms inside the sentence; without it they come back as their keys.
 */
export function describeCall(name: string, args: Json, term: Term = key => key): CallDescription | null {
  const make = DESCRIPTIONS[name];
  return make ? make(args, term) : null;
}

const COSTS: Record<string, CostKind> = {
  start_generation_job: "ai", start_rewrite_job: "ai", create_generation_batch: "ai", drops_history_ai: "ai",
  pbn_campaign_apply: "ai", publish_post: "ai",
  research_keywords: "serp", check_plagiarism: "serp", serp_index_check: "serp", index_check_queue: "serp",
  local_grid_scan_run: "serp", local_grid_preset_run: "serp",
  drops_enrich_refdomains: "metrics", drops_enrich_tf: "metrics", drops_dr_history: "metrics",
};

/** What a paid tool spends; "ai" for a paid tool nobody has classified yet. */
export function costKind(name: string): CostKind {
  return COSTS[name] ?? "ai";
}

/** The arguments as the card shows them when there is no plainer way: compact, and cut. */
export function argsPreview(args: Json, max = 600): string {
  let text: string;
  try { text = JSON.stringify(args, null, 1); } catch { text = String(args); }
  return text.length > max ? `${text.slice(0, max)}\n…` : text;
}
