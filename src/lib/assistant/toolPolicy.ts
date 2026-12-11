// What the assistant may call on its own, what waits for a click, and how 116 tools are made
// small enough to ride along on every model turn.
//
// Three decisions live here and nowhere else:
//
//   1. CLASS. The registry says what a tool costs and whether the external MCP may call it; it
//      does not say whether a person sitting in a chat would want it fired without asking. Reads
//      run at once. Everything that writes, spends or starts a job waits for a confirmation card
//      (agent.ts). In between are free actions — the bounded jobs behind buttons on /drops,
//      /indexer and /serp-monitor — which run at once, because making the user click "run" for
//      what a button does is not safety, it is friction.
//
//      The registry flags only five tools `readOnly: false`, and that is correct for MCP: there,
//      an unflagged mutator still needs the `act` capability, which is the same line the UI
//      draws. Changing those flags would change what external agents are allowed, so the
//      assistant's own list is kept here instead. toolPolicy.test.ts reads the registry's source
//      and pins every tool's class, so a tool added later cannot slip past unnoticed.
//
//   2. SIZE. The registry's descriptions are written for an agent that has all the time in the
//      world: they total about 68,000 characters, and with the schemas about 127,000 — roughly
//      30,000 tokens on every turn, before a single word of conversation. Descriptions are cut
//      to their opening sentences and schemas to what fills a parameter, which brings the whole
//      registry to about 80,000.
//
//   3. SCOPE. Even compacted, 116 tools is a lot to choose from and a lot to pay for on a
//      provider without prompt caching. Each turn carries the core set plus the tools of the page
//      the user has open, and the two meta tools reach the rest: search_tools finds a name,
//      load_tools activates it for the rest of the chat.

import type { ToolDef, Json } from "@/lib/llmTools";
import { CORE_TOOLS, META_TOOLS, MODULE_TOOLS, moduleKey } from "./assistantMap";

/** The slice of a registry tool this module reads. McpTool satisfies it. */
export interface ToolLike {
  name: string;
  cost: string;
  readOnly?: boolean;
  destructive?: boolean;
  capability?: string;
  description: string;
  inputSchema: Json;
}

export type ToolClass = "meta" | "read" | "act" | "write" | "paid";

// ─── 1. Class ───────────────────────────────────────────────────────────────────

/**
 * Free actions that change the instance's state the way a button does: bounded, idempotent
 * slices of a pipeline, run at once like the button that starts them.
 */
const ACT_TOOLS: ReadonlySet<string> = new Set([
  // One bounded slice each of the /drops funnel.
  "drops_prefilter", "drops_check", "drops_toxicity", "drops_enrich_wayback", "drops_enrich_dr",
  // Queue jobs behind the /indexer and /magiclinks buttons.
  "indexer_redistribute_queue", "magiclinks_queue_donors",
  // "Check now" on /serp-monitor.
  "serpmon_run",
  // Scores a domain's archived snapshots; nothing the user set up is changed.
  "pbn_prescan",
]);

/**
 * Mutators the registry leaves unflagged. Over MCP they are free actions; here they are changes
 * to what the user made by hand, so they wait for the click.
 */
const CONFIRM_TOOLS: ReadonlySet<string> = new Set([
  "drops_ingest",             // imports a list as a new catalogue run
  "drops_groups",             // creates, renames and deletes groups; assigns rows
  "local_grid_preset_create",
  "local_grid_preset_delete",
  "batch_action",             // pause / resume / cancel / retry / configure generation batches
  "pbn_restore",              // writes a restored site to disk
  "pbn_export_zip",           // writes a ZIP
]);

/** Tools whose class depends on the arguments the model sent. */
const CONFIRM_WHEN: Record<string, (args: Json) => boolean> = {
  // Without `watch` it only lists the watchlist.
  drops_watch: a => a.watch !== undefined && a.watch !== null,
  // Deterministic and free by default; `allow_llm` hands the items to a paid repair pass.
  fit_meta: a => a.allow_llm === true,
};

/** Reads whose name begins with a word that otherwise means "changes something". */
const READ_DESPITE_NAME: ReadonlySet<string> = new Set(["publish_list_connections", "publish_list_posts"]);

/**
 * A net for tools that do not exist yet. A tool added to the registry after this file was
 * written is classed by its flags; one whose name is built from a mutating verb waits for the
 * click until someone has looked at it and put it in ACT_TOOLS or removed the verb.
 */
const MUTATING_NAME =
  /^(create|delete|update|save|write|publish|set|batch|export|import|ingest|apply|restore|start|stop|cancel|pause|resume|run|retry|assign|send|mark|toggle|enable|disable|clear|reset|move|merge|revoke)_|(^|_)(create|delete|update|ingest|restore|export|apply|run)$/;

/** `confirm` is the human's word in a paid tool call. The model's copy never counts. */
export const CONFIRM_ARG = "confirm";

/** Whether a call may spend or change without the user pressing Run. */
export const waitsForConfirm = (cls: string): boolean => cls === "write" || cls === "paid";

/**
 * The class of one call. `paid` is reported separately from `write` because the card says so —
 * a price is shown before a paid call, everywhere in the app.
 */
export function classifyTool(tool: Pick<ToolLike, "name" | "cost" | "readOnly">, args: Json = {}): ToolClass {
  const name = tool.name;
  if ((META_TOOLS as readonly string[]).includes(name)) return "meta";
  if (tool.cost === "paid") return "paid";
  if (tool.readOnly === false) return "write";
  if (CONFIRM_TOOLS.has(name) || CONFIRM_WHEN[name]?.(args)) return "write";
  if (READ_DESPITE_NAME.has(name)) return "read";
  if (ACT_TOOLS.has(name)) return "act";
  if (MUTATING_NAME.test(name)) return "write";
  return "read";
}

/** The card for a deletion or a cancellation is drawn as one: red, and named as final. */
export function isDangerous(tool: Pick<ToolLike, "name" | "destructive">, args: Json = {}): boolean {
  if (tool.destructive === true) return true;
  if (/^delete_|_delete$/.test(tool.name)) return true;
  // batch_action and drops_groups take what they do as an argument.
  return typeof args.action === "string" && /^(delete|cancel)/i.test(args.action);
}

/**
 * The arguments a call runs with once the user has approved it: the model's, with any `confirm`
 * it wrote thrown away, and the flag set for the tools whose handler demands it.
 */
export function approvedArgs(tool: Pick<ToolLike, "name" | "cost">, args: Json): Json {
  const { [CONFIRM_ARG]: _dropped, ...rest } = args;
  const needsFlag = tool.cost === "paid" || (tool.name === "fit_meta" && args.allow_llm === true);
  return needsFlag ? { ...rest, [CONFIRM_ARG]: true } : rest;
}

// ─── 2. Size ────────────────────────────────────────────────────────────────────

export const DESCRIPTION_MAX = 300;
export const PROPERTY_DESCRIPTION_MAX = 100;

/** The opening of a description, ended on a sentence where there is one. */
export function shorten(text: string, max: number): string {
  const flat = text.trim().replace(/\s+/g, " ");
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max);
  const dot = cut.lastIndexOf(". ");
  return dot > max / 2 ? cut.slice(0, dot + 1) : `${cut.slice(0, max - 1).trimEnd()}…`;
}

/** The words a parameter is filled with: everything that constrains a value, nothing that decorates it. */
const SCHEMA_KEYS: ReadonlySet<string> = new Set(["type", "properties", "required", "enum", "items", "anyOf", "oneOf", "description"]);

/** A JSON Schema reduced to those keys, recursively, with its prose cut short. */
export function compactSchema(schema: unknown): Record<string, unknown> {
  const out = compactNode(schema);
  return out && typeof out === "object" && !Array.isArray(out) ? (out as Record<string, unknown>) : {};
}

function compactNode(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(compactNode);
  // A bare value — a type name, an enum entry, a required property — is already minimal.
  if (!node || typeof node !== "object") return node;
  const src = node as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(src)) {
    if (!SCHEMA_KEYS.has(key)) continue;
    if (key === "description") {
      const d = shorten(String(src[key] ?? ""), PROPERTY_DESCRIPTION_MAX);
      if (d) out.description = d;
    } else if (key === "type") {
      // `["string","null"]` means one type that may be absent; every wire format has its own
      // spelling for the second half, and none of them needs it to pick a value.
      if (Array.isArray(src.type)) out.type = src.type.find(t => t !== "null") ?? "string";
      else out.type = src.type;
    } else if (key === "properties" && src.properties && typeof src.properties === "object" && !Array.isArray(src.properties)) {
      // The keys of `properties` are parameter names, not schema keywords: every one is kept.
      out.properties = Object.fromEntries(Object.entries(src.properties as Record<string, unknown>).map(([name, sub]) => [name, compactNode(sub)]));
    } else {
      out[key] = compactNode(src[key]);
    }
  }
  return out;
}

/** Every wire format wants a tool's parameters as an object schema, even for a tool that takes none. */
function objectSchema(schema: Record<string, unknown>): Record<string, unknown> {
  return { ...schema, type: "object", properties: schema.properties && typeof schema.properties === "object" ? schema.properties : {} };
}

/** The definition a model is given for one tool. */
export function compactTool(tool: ToolLike): ToolDef {
  return {
    name: tool.name,
    description: shorten(tool.description, DESCRIPTION_MAX) || tool.name,
    parameters: objectSchema(compactSchema(tool.inputSchema)),
  };
}

/** Rough size of a tool list as it will be sent, for the log and for the tests. */
export function manifestChars(tools: ToolDef[]): number {
  return tools.reduce((n, t) => n + t.description.length + JSON.stringify(t.parameters).length, 0);
}

// ─── 3. Scope ───────────────────────────────────────────────────────────────────

/**
 * The tools one model turn sees: the core set, the open page's set, what the chat has loaded,
 * and the two meta tools. Registry order is kept so the list a provider caches is stable.
 */
export function scopedTools(all: ToolLike[], page: { kind: string; tab?: string } | null, loaded: readonly string[]): { tools: ToolLike[]; hidden: number } {
  const wanted = new Set<string>([...CORE_TOOLS, ...(MODULE_TOOLS[moduleKey(page)] ?? []), ...loaded]);
  const tools = all.filter(t => wanted.has(t.name));
  return { tools, hidden: all.length - tools.length };
}

const STOP_WORDS: ReadonlySet<string> = new Set([
  "the", "a", "an", "and", "or", "of", "for", "to", "in", "on", "my", "me", "what", "which", "how", "is", "are", "all", "get", "show", "find", "list",
]);

/** The words of a request: Latin (with the Cyrillic extensions), or a run of CJK letters. The registry is English; a query may not be. */
const queryWords = (query: string): string[] =>
  query.toLowerCase().match(/[a-z0-9а-яёєіїґ]+|[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]+/g) ?? [];

/** Every tool matching the words of a request, best first — what search_tools returns. */
export function searchTools(all: ToolLike[], query: string, limit = 12): { name: string; summary: string }[] {
  const words = queryWords(query).filter(w => w.length >= 2 && !STOP_WORDS.has(w));
  if (!words.length) return [];
  const scored = all.map(tool => {
    const segments = tool.name.split("_");
    const haystack = `${tool.name} ${tool.description}`.toLowerCase();
    let score = 0;
    for (const w of words) {
      if (segments.includes(w)) score += 5;
      else if (segments.some(s => s.startsWith(w) || w.startsWith(s))) score += 3;
      else if (haystack.includes(w)) score += 1;
    }
    return { tool, score };
  }).filter(x => x.score > 0);
  scored.sort((a, b) => b.score - a.score || a.tool.name.localeCompare(b.tool.name));
  return scored.slice(0, Math.max(1, Math.min(20, limit))).map(({ tool }) => ({ name: tool.name, summary: shorten(tool.description, 160) }));
}

/** How many tools a chat may load on top of its set — the scope is what keeps turns cheap. */
export const LOADED_TOOLS_MAX = 40;
export const LOAD_TOOLS_AT_ONCE = 10;

export const META_TOOL_DEFS: ToolDef[] = [
  {
    name: "search_tools",
    description:
      "Find tools that are not in your current list (they belong to other pages of the app). Returns names with one-line summaries; call load_tools with the names to activate them, then call them.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "What you need to do, in keywords (e.g. \"expired domains wayback\", \"outreach prospect\")." },
        limit: { type: "integer", description: "How many results to return (1-20)." },
      },
      required: ["query"],
    },
  },
  {
    name: "load_tools",
    description: "Activate tools for this chat by name, after search_tools. Returns their full definitions; they can then be called.",
    parameters: {
      type: "object",
      properties: {
        names: { type: "array", items: { type: "string" }, description: `Tool names to activate (at most ${LOAD_TOOLS_AT_ONCE}).` },
      },
      required: ["names"],
    },
  },
];
