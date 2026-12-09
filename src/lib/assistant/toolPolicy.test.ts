import "./serverOnlyStub";
import assert from "node:assert/strict";
import { test } from "node:test";
import { CORE_TOOLS, MODULE_TOOLS, PAGE_CHIPS, moduleKey } from "./assistantMap";
import {
  approvedArgs, classifyTool, compactSchema, compactTool, isDangerous, manifestChars, scopedTools, searchTools,
  shorten, waitsForConfirm, type ToolLike,
} from "./toolPolicy";

// The real registry: a tool added later must land in a class someone chose.
const registry = async (): Promise<ToolLike[]> => (await import("@/lib/mcp/tools")).MCP_TOOLS as unknown as ToolLike[];

test("every paid tool waits for the click, and so does every tool flagged as writing", async () => {
  for (const tool of await registry()) {
    const cls = classifyTool(tool);
    if (tool.cost === "paid") assert.equal(cls, "paid", tool.name);
    if (tool.readOnly === false) assert.ok(waitsForConfirm(cls), tool.name);
  }
});

test("the registry's unflagged mutators wait for the click too", async () => {
  const byName = new Map((await registry()).map(t => [t.name, t]));
  for (const name of ["drops_ingest", "drops_groups", "batch_action", "pbn_restore", "pbn_export_zip", "local_grid_preset_create", "local_grid_preset_delete"]) {
    const tool = byName.get(name);
    assert.ok(tool, `${name} is gone from the registry — update toolPolicy.ts`);
    assert.equal(classifyTool(tool), "write", name);
  }
});

test("every tool's class is pinned: a new tool or a changed flag fails here until someone decides", async () => {
  const classes: Record<string, string[]> = {};
  for (const tool of await registry()) (classes[classifyTool(tool)] ??= []).push(tool.name);
  for (const list of Object.values(classes)) list.sort();
  assert.deepEqual(classes.act, [
    "drops_check", "drops_enrich_dr", "drops_enrich_wayback", "drops_prefilter", "drops_toxicity",
    "indexer_redistribute_queue", "magiclinks_queue_donors", "pbn_prescan", "serpmon_run",
  ]);
  assert.deepEqual(classes.write, [
    "batch_action", "create_outreach_campaign", "drops_groups", "drops_ingest", "local_grid_preset_create",
    "local_grid_preset_delete", "pbn_export_zip", "pbn_restore", "save_outreach_prospect", "update_outreach_prospect",
    "update_site_context",
  ]);
  assert.deepEqual(classes.paid, [
    "check_plagiarism", "create_generation_batch", "drops_dr_history", "drops_enrich_refdomains", "drops_enrich_tf",
    "drops_history_ai", "index_check_queue", "local_grid_preset_run", "local_grid_scan_run", "pbn_campaign_apply",
    "publish_post", "research_keywords", "serp_index_check", "start_generation_job", "start_rewrite_job",
  ]);
});

test("a tool whose class depends on its arguments is held only when it would change something", () => {
  const watch = { name: "drops_watch", cost: "local" };
  assert.equal(classifyTool(watch, {}), "read");
  assert.equal(classifyTool(watch, { watch: ["a.com"] }), "write");
  const fit = { name: "fit_meta", cost: "local" };
  assert.equal(classifyTool(fit, {}), "read");
  assert.equal(classifyTool(fit, { allow_llm: true }), "write");
  assert.deepEqual(approvedArgs(fit, { allow_llm: true, confirm: false }), { allow_llm: true, confirm: true });
});

test("a future tool with a mutating name waits for the click even without flags", () => {
  for (const name of ["delete_report", "create_widget", "widgets_apply", "set_owner", "send_digest"]) {
    assert.equal(classifyTool({ name, cost: "local" }), "write", name);
  }
  assert.equal(classifyTool({ name: "get_widgets", cost: "local" }), "read");
});

test("the model's confirm never survives: dropped from a free call, set by the app on a paid one", () => {
  assert.deepEqual(approvedArgs({ name: "update_site_context", cost: "local" }, { site: "a", confirm: true }), { site: "a" });
  assert.deepEqual(approvedArgs({ name: "start_rewrite_job", cost: "paid" }, { url: "u", confirm: false }), { url: "u", confirm: true });
});

test("deletions and cancellations are drawn as dangerous", () => {
  assert.equal(isDangerous({ name: "local_grid_preset_delete" }), true);
  assert.equal(isDangerous({ name: "batch_action" }, { action: "cancel" }), true);
  assert.equal(isDangerous({ name: "batch_action" }, { action: "pause" }), false);
  assert.equal(isDangerous({ name: "drops_groups" }, { action: "delete_group" }), true);
});

test("every name in the routing tables exists in the registry", async () => {
  const names = new Set((await registry()).map(t => t.name));
  for (const name of CORE_TOOLS) assert.ok(names.has(name), `core: ${name}`);
  for (const [page, list] of Object.entries(MODULE_TOOLS)) for (const name of list) assert.ok(names.has(name), `${page}: ${name}`);
});

test("one turn's tool list stays small on every page", async () => {
  const all = await registry();
  const full = manifestChars(all.map(compactTool));
  // The registry as the MCP serves it is about 127,000 characters.
  assert.ok(full < 90_000, `compacted registry: ${full}`);
  // The core set rides along on every turn of every chat.
  const core = manifestChars(scopedTools(all, null, []).tools.map(compactTool));
  assert.ok(core < 12_000, `core set: ${core}`);
  const pages = [null, ...Object.keys(MODULE_TOOLS).map(k => {
    const [kind, tab] = k.split(":");
    return tab ? { kind, tab } : { kind };
  })];
  for (const page of pages) {
    const { tools } = scopedTools(all, page, []);
    const size = manifestChars(tools.map(compactTool));
    assert.ok(size < 30_000, `${moduleKey(page)}: ${size} characters`);
  }
});

test("every page chip maps to a module key the routing knows", () => {
  for (const key of Object.keys(PAGE_CHIPS)) assert.ok(key in MODULE_TOOLS || key === "dashboard", key);
});

test("compactSchema keeps what fills a value and drops the rest", () => {
  const out = compactSchema({
    type: "object", additionalProperties: false, $schema: "x",
    properties: { site: { type: ["string", "null"], description: "x".repeat(400), examples: ["a"] } },
    required: ["site"],
  });
  assert.deepEqual(Object.keys(out).sort(), ["properties", "required", "type"]);
  const site = (out.properties as Record<string, Record<string, unknown>>).site;
  assert.equal(site.type, "string");
  assert.ok(String(site.description).length <= 100);
  assert.equal(site.examples, undefined);
});

test("a tool without parameters still gets an object schema", () => {
  const def = compactTool({ name: "list_sites", cost: "local", description: "Lists sites.", inputSchema: {} });
  assert.deepEqual(def.parameters, { type: "object", properties: {} });
});

test("shorten ends on a sentence where it can", () => {
  const text = `${"First sentence goes on. ".repeat(10)}Tail`;
  const out = shorten(text, 100);
  assert.ok(out.length <= 100 && out.endsWith("."), out);
});

test("search finds tools by the words of a request, in other languages' scripts too", async () => {
  const all = await registry();
  const hits = searchTools(all, "expired domains wayback").map(h => h.name);
  assert.ok(hits.includes("drops_enrich_wayback"), hits.join(","));
  assert.deepEqual(searchTools(all, "the of and"), []);
  assert.doesNotThrow(() => searchTools(all, "найди беклинки 反向链接"));
});
