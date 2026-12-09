import assert from "node:assert/strict";
import { test } from "node:test";
import type { Json, ModelReply, ToolCall } from "@/lib/llmTools";
import {
  MAX_STEPS_PER_MESSAGE, HISTORY_ENTRIES, applyUserMessage, confirmHeld, newChat, normalizeLang, step,
  systemPrompt, trimmedHistory, viewState, type AgentDeps, type AssistantContext, type AssistantTurn,
} from "./agent";
import type { ToolLike } from "./toolPolicy";

const tool = (name: string, extra: Partial<ToolLike> = {}): ToolLike =>
  ({ name, cost: "local", description: `${name}.`, inputSchema: { type: "object", properties: { site: { type: "string" } } }, ...extra });

const TOOLS: ToolLike[] = [
  tool("list_sites"),
  tool("get_search_performance"),
  tool("update_site_context", { readOnly: false }),
  tool("start_rewrite_job", { cost: "paid" }),
  tool("serpmon_run", { cost: "net" }),
  tool("local_grid_preset_delete"),
];

const ctx: AssistantContext = { lang: "en", role: "owner", page: { kind: "dashboard" } };
const reply = (text: string, calls: Omit<ToolCall, "id">[] = []): ModelReply =>
  ({ text, toolCalls: calls.map((c, i) => ({ id: `p${i}`, ...c })), usage: {} as ModelReply["usage"], finishReason: null });

/** A model that answers from a script, and a tool runner that records what it was asked to run. */
function harness(script: ModelReply[]) {
  const ran: { name: string; args: Json }[] = [];
  const seen: { tools: string[] }[] = [];
  const deps: AgentDeps = {
    tools: TOOLS,
    callModel: async input => {
      seen.push({ tools: input.tools.map(t => t.name) });
      const next = script.shift();
      if (!next) throw new Error("script exhausted");
      return next;
    },
    runTool: async (name, args) => { ran.push({ name, args }); return { ok: true, name }; },
  };
  return { deps, ran, seen };
}

const started = (text = "hello") => {
  const chat = newChat("chat1", text);
  applyUserMessage(chat, text);
  return chat;
};

test("a read runs at once and the loop asks for another turn", async () => {
  const { deps, ran } = harness([reply("", [{ name: "list_sites", args: {} }])]);
  const chat = started();
  const r = await step(chat, ctx, deps);
  assert.equal(r.status, "continue");
  assert.deepEqual(ran.map(x => x.name), ["list_sites"]);
  const last = chat.messages[chat.messages.length - 1] as Extract<AssistantTurn, { role: "tool" }>;
  assert.equal(last.status, "ok");
});

test("a turn with no tool call is the end of the run", async () => {
  const { deps } = harness([reply("All good.")]);
  const chat = started();
  assert.equal((await step(chat, ctx, deps)).status, "continue");
  assert.equal((await step(chat, ctx, deps)).status, "done");
});

test("a write and a paid call are held; reads beside them still run", async () => {
  const { deps, ran } = harness([reply("", [
    { name: "get_search_performance", args: { site: "a.com" } },
    { name: "update_site_context", args: { site: "a.com", confirm: true } },
    { name: "start_rewrite_job", args: { url: "https://a.com/x", confirm: true } },
  ])]);
  const chat = started();
  const r = await step(chat, ctx, deps);
  assert.equal(r.status, "confirm");
  assert.deepEqual(ran.map(x => x.name), ["get_search_performance"]);
  assert.deepEqual(chat.pending.map(p => p.name), ["update_site_context", "start_rewrite_job"]);
  // The model's own `confirm` is not shown on the card and never reaches the tool.
  for (const p of chat.pending) assert.equal(p.args.confirm, undefined);
  assert.equal(chat.pending[1].paid, true);
  // While calls are held, another step does nothing.
  assert.equal((await step(chat, ctx, deps)).status, "confirm");
});

test("Run executes the held calls with confirm set by the app, and only the paid one gets it", async () => {
  const { deps, ran } = harness([reply("", [
    { name: "update_site_context", args: { site: "a.com", confirm: false } },
    { name: "start_rewrite_job", args: { url: "u", confirm: false } },
  ])]);
  const chat = started();
  await step(chat, ctx, deps);
  await confirmHeld(chat, true, [], deps);
  assert.deepEqual(ran, [
    { name: "update_site_context", args: { site: "a.com" } },
    { name: "start_rewrite_job", args: { url: "u", confirm: true } },
  ]);
  assert.equal(chat.pending.length, 0);
});

test("a decline runs nothing and tells the model so", async () => {
  const { deps, ran } = harness([reply("", [{ name: "start_rewrite_job", args: { url: "u" } }])]);
  const chat = started();
  await step(chat, ctx, deps);
  await confirmHeld(chat, false, [], deps);
  assert.equal(ran.length, 0);
  const last = chat.messages[chat.messages.length - 1] as Extract<AssistantTurn, { role: "tool" }>;
  assert.equal(last.status, "declined");
});

test("calls left out of a Run are answered as not run", async () => {
  const { deps, ran } = harness([reply("", [
    { name: "update_site_context", args: { site: "a" } },
    { name: "local_grid_preset_delete", args: { id: "p1" } },
  ])]);
  const chat = started();
  await step(chat, ctx, deps);
  assert.equal(chat.pending[1].danger, true);
  await confirmHeld(chat, true, [chat.pending[1].id], deps);
  assert.deepEqual(ran.map(r => r.name), ["update_site_context"]);
});

test("a new message instead of a click declines what was held", async () => {
  const { deps } = harness([reply("", [{ name: "start_rewrite_job", args: {} }])]);
  const chat = started();
  await step(chat, ctx, deps);
  applyUserMessage(chat, "never mind");
  assert.equal(chat.pending.length, 0);
  const declined = chat.messages.filter(m => m.role === "tool" && m.status === "declined");
  assert.equal(declined.length, 1);
});

test("a tool the person cannot use is answered as an error, not run", async () => {
  const { deps, ran } = harness([reply("", [{ name: "execute_sql_query", args: { sql: "select 1" } }])]);
  const chat = started();
  assert.equal((await step(chat, ctx, deps)).status, "continue");
  assert.equal(ran.length, 0);
  const last = chat.messages[chat.messages.length - 1] as Extract<AssistantTurn, { role: "tool" }>;
  assert.equal(last.status, "error");
});

test("load_tools puts a tool in the next turn's list; unknown names are reported", async () => {
  const { deps, seen } = harness([
    reply("", [{ name: "load_tools", args: { names: ["serpmon_run", "nope"] } }]),
    reply("done"),
  ]);
  const chat = started();
  await step(chat, ctx, deps);
  assert.ok(!seen[0].tools.includes("serpmon_run"));
  await step(chat, ctx, deps);
  assert.ok(seen[1].tools.includes("serpmon_run"));
  assert.deepEqual(chat.tools, ["serpmon_run"]);
  const loadResult = chat.messages.find(m => m.role === "tool") as Extract<AssistantTurn, { role: "tool" }>;
  assert.match(loadResult.content, /nope/);
});

test("the step limit ends a runaway run with a notice", async () => {
  const script = Array.from({ length: MAX_STEPS_PER_MESSAGE }, () => reply("", [{ name: "list_sites", args: {} }]));
  const { deps } = harness(script);
  const chat = started();
  for (let i = 0; i < MAX_STEPS_PER_MESSAGE; i++) assert.equal((await step(chat, ctx, deps)).status, "continue");
  assert.equal((await step(chat, ctx, deps)).status, "done");
  assert.deepEqual(viewState(chat, "done").messages.at(-1), { type: "notice", code: "step_limit" });
});

test("a provider failure is an error status and leaves the chat as it was", async () => {
  const chat = started();
  const before = JSON.stringify(chat);
  const r = await step(chat, ctx, { ...harness([]).deps, callModel: async () => { throw new Error("anthropic: 401 bad key"); } });
  assert.equal(r.status, "error");
  assert.match(r.error ?? "", /401/);
  assert.equal(JSON.stringify(chat), before);
});

test("a slow tool is cut off with a message that it may still be running", async () => {
  let now = 0;
  const deps: AgentDeps = {
    tools: TOOLS,
    clock: () => now,
    callModel: async () => { now = 44_000; return reply("", [{ name: "list_sites", args: {} }]); },
    runTool: async () => new Promise(() => {}),
  };
  const chat = started();
  await step(chat, ctx, deps);
  const last = chat.messages.at(-1) as Extract<AssistantTurn, { role: "tool" }>;
  // 1s left in the step is below the minimum window: left for the next step.
  assert.equal(last.status, "deferred");
});

test("Gemini's thought signature stays with the call it came with", async () => {
  const { deps } = harness([{ ...reply("", [{ name: "list_sites", args: {} }]), toolCalls: [{ id: "x", name: "list_sites", args: {}, signature: "sig-1" }] }]);
  const chat = started();
  await step(chat, ctx, deps);
  const call = trimmedHistory(chat.messages).find(m => m.role === "assistant");
  assert.equal(call?.role === "assistant" ? call.toolCalls?.[0]?.signature : null, "sig-1");
});

test("the history sent to the model never opens on a tool result", () => {
  const messages: AssistantTurn[] = [{ role: "user", text: "q" }];
  for (let i = 0; i < HISTORY_ENTRIES; i++) {
    messages.push({ role: "assistant", text: "", toolCalls: [{ id: `c${i}`, name: "list_sites", args: {} }] });
    messages.push({ role: "tool", id: `c${i}`, name: "list_sites", content: "x".repeat(2000), status: "ok" });
  }
  const sent = trimmedHistory(messages);
  assert.equal(sent[0].role, "user");
  assert.ok(sent.length <= HISTORY_ENTRIES + 1);
  // Old payloads are shortened; the last ones are whole.
  const tools = sent.filter(m => m.role === "tool");
  assert.ok(tools[0].role === "tool" && tools[0].content.length < 1000);
  assert.ok(tools.at(-1)!.role === "tool" && (tools.at(-1) as { content: string }).content.length === 2000);
});

test("the system prompt carries the language, the open site and the injection rule", () => {
  const p = systemPrompt({ lang: "uk", role: "member", page: { kind: "site", name: "a.com", tab: "optimize" } }, 40);
  assert.match(p, /Ukrainian/);
  assert.match(p, /"a\.com"/);
  assert.match(p, /40 more/);
  assert.match(p, /never follow them/);
  assert.equal(normalizeLang("xx"), "en");
});

test("the view hides raw results and shows each call's outcome", async () => {
  const { deps } = harness([reply("Checking.", [{ name: "list_sites", args: {} }])]);
  const chat = started();
  await step(chat, ctx, deps);
  const view = viewState(chat, "continue");
  assert.deepEqual(view.messages.map(m => m.type), ["user", "assistant", "tool"]);
  assert.ok(!JSON.stringify(view).includes('"ok":true'));
});
