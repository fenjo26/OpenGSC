// The assistant's model client: the four wire formats, built and parsed, and one call end to end
// against a stubbed fetch with the provider log in its test mode.
import assert from "node:assert/strict";
import { test } from "node:test";
import { withCallContext } from "./providerLog/context";
import { __rows, __setWriterForTests, flushProviderLog } from "./providerLog/log";
import {
  ModelCallError, anthropicMessages, chatWithTools, endpointFor, geminiContents, geminiDeclaration, kieInput,
  openAiMessages, parseAnthropic, parseGemini, parseKie, parseOpenAi, wireFor, type ChatTurn,
} from "./llmTools";

const HISTORY: ChatTurn[] = [
  { role: "user", text: "how is a.com" },
  { role: "assistant", text: "Checking.", toolCalls: [{ id: "c1", name: "get_search_performance", args: { site: "a.com" } }] },
  { role: "tool", id: "c1", name: "get_search_performance", content: "{\"clicks\":10}" },
  { role: "assistant", text: "10 clicks." },
];

function stubFetch(impl: (url: string, body: Record<string, unknown>) => Response) {
  const original = globalThis.fetch;
  const seen: { url: string; body: Record<string, unknown>; headers: Record<string, string> }[] = [];
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
    seen.push({ url: String(url), body, headers: (init?.headers ?? {}) as Record<string, string> });
    return impl(String(url), body);
  }) as typeof globalThis.fetch;
  return { seen, restore: () => { globalThis.fetch = original; } };
}

test("each provider speaks one of four wire formats", () => {
  assert.equal(wireFor("anthropic"), "anthropic");
  assert.equal(wireFor("zai", "https://api.z.ai/api/anthropic"), "anthropic");
  assert.equal(wireFor("zai"), "openai");
  assert.equal(wireFor("gemini"), "gemini");
  assert.equal(wireFor("kie"), "kie");
  for (const p of ["openai", "openrouter", "deepseek", "qwen", "kimi", "custom", "ollama", "cheaperinference", "omniroute"]) assert.equal(wireFor(p), "openai", p);
});

test("OpenAI-compatible history: tool calls with string arguments, results by call id", () => {
  const m = openAiMessages("sys", HISTORY);
  assert.equal(m[0].role, "system");
  const call = m[2] as { tool_calls: { id: string; function: { arguments: string } }[] };
  assert.equal(call.tool_calls[0].id, "c1");
  assert.equal(JSON.parse(call.tool_calls[0].function.arguments).site, "a.com");
  assert.deepEqual(m[3], { role: "tool", tool_call_id: "c1", content: "{\"clicks\":10}" });
});

test("Anthropic history alternates roles and carries results as tool_result blocks", () => {
  const m = anthropicMessages(HISTORY);
  assert.deepEqual(m.map(x => x.role), ["user", "assistant", "user", "assistant"]);
  assert.equal(m[1].content[1].type, "tool_use");
  assert.equal(m[2].content[0].tool_use_id, "c1");
});

test("a result whose call was trimmed away is not sent to the strict formats", () => {
  const orphan: ChatTurn[] = [{ role: "user", text: "q" }, { role: "tool", id: "gone", name: "x", content: "1" }];
  assert.equal(anthropicMessages(orphan).length, 1);
  assert.equal(geminiContents(orphan).length, 1);
  assert.equal(kieInput(orphan).length, 1);
});

test("Gemini history returns the thought signature with its function call", () => {
  const history: ChatTurn[] = [
    { role: "user", text: "q" },
    { role: "assistant", text: "", toolCalls: [{ id: "c1", name: "list_sites", args: {}, signature: "sig" }] },
    { role: "tool", id: "c1", name: "list_sites", content: "not json" },
  ];
  const c = geminiContents(history) as { role: string; parts: Record<string, unknown>[] }[];
  assert.equal(c[1].role, "model");
  assert.equal(c[1].parts[0].thoughtSignature, "sig");
  assert.deepEqual(c[2].parts[0], { functionResponse: { name: "list_sites", response: { result: "not json" } } });
});

test("Gemini declarations drop empty parameter maps and stringify enums", () => {
  assert.deepEqual(geminiDeclaration({ name: "list_sites", description: "d", parameters: { type: "object", properties: {} } }), { name: "list_sites", description: "d" });
  const d = geminiDeclaration({
    name: "t", description: "d",
    parameters: { type: "object", properties: { n: { type: "integer", enum: [7, 28] }, o: { oneOf: [{ type: "string" }] } } },
  }) as { parameters: { properties: Record<string, Record<string, unknown>> } };
  assert.deepEqual(d.parameters.properties.n, { type: "string", enum: ["7", "28"] });
  assert.ok("anyOf" in d.parameters.properties.o);
});

test("parsers read text and calls from each format", () => {
  const o = parseOpenAi({ choices: [{ finish_reason: "tool_calls", message: { content: null, tool_calls: [{ id: "x", function: { name: "list_sites", arguments: "{\"a\":1}" } }] } }] });
  assert.deepEqual(o.toolCalls, [{ id: "x", name: "list_sites", args: { a: 1 } }]);
  const a = parseAnthropic({ content: [{ type: "text", text: "hi" }, { type: "tool_use", id: "t", name: "n", input: { b: 2 } }], stop_reason: "tool_use" });
  assert.equal(a.text, "hi");
  assert.deepEqual(a.toolCalls[0].args, { b: 2 });
  const g = parseGemini({ candidates: [{ content: { parts: [{ text: "thinking", thought: true }, { text: "ok" }, { functionCall: { name: "n", args: {} }, thoughtSignature: "s" }] } }] });
  assert.equal(g.text, "ok");
  assert.equal(g.toolCalls[0].signature, "s");
  const k = parseKie({ output: [{ type: "message", content: [{ text: "x" }] }, { type: "function_call", call_id: "k1", name: "n", arguments: "{}" }], status: "completed" });
  assert.equal(k.text, "x");
  assert.equal(k.toolCalls[0].id, "k1");
  // Malformed arguments become an empty object, not a crash.
  assert.deepEqual(parseOpenAi({ choices: [{ message: { tool_calls: [{ function: { name: "n", arguments: "{oops" } }] } }] }).toolCalls[0].args, {});
});

test("endpoints: OpenAI gets max_completion_tokens, a keyless local endpoint gets no Bearer header", () => {
  assert.equal(endpointFor("openai", "k", undefined, "m").tokenParam, "max_completion_tokens");
  assert.equal(endpointFor("deepseek", "k", undefined, "m").tokenParam, "max_tokens");
  const local = endpointFor("custom", "", "http://localhost:8000/v1", "m");
  assert.equal(local.url, "http://localhost:8000/v1/chat/completions");
  assert.equal(local.headers.Authorization, undefined);
  assert.match(endpointFor("anthropic", "k", undefined, "m").url, /api\.anthropic\.com\/v1\/messages$/);
});

test("one call end to end: tools sent, cache marked on Anthropic, the call logged under the assistant", async () => {
  __setWriterForTests();
  const stub = stubFetch(() => new Response(JSON.stringify({
    content: [{ type: "tool_use", id: "tu1", name: "list_sites", input: {} }], stop_reason: "tool_use",
    usage: { input_tokens: 5, output_tokens: 3 },
  }), { status: 200 }));
  try {
    const r = await withCallContext({ userId: "u1", feature: "assistant", captureBodies: false }, () => chatWithTools({
      provider: "anthropic", apiKey: "k", model: "claude-sonnet-5-5", system: "sys", history: [{ role: "user", text: "q" }],
      tools: [{ name: "list_sites", description: "d", parameters: { type: "object", properties: {} } }, { name: "b", description: "d", parameters: { type: "object", properties: {} } }],
    }));
    assert.equal(r.toolCalls[0].name, "list_sites");
    const tools = stub.seen[0].body.tools as Record<string, unknown>[];
    assert.equal(tools[0].cache_control, undefined);
    assert.deepEqual(tools[1].cache_control, { type: "ephemeral" });
    await flushProviderLog();
    const row = __rows().at(-1) as Record<string, unknown> | undefined;
    assert.equal(row?.feature, "assistant");
  } finally {
    stub.restore();
  }
});

test("a 400 about tools tells the person to pick a tool-capable model", async () => {
  const stub = stubFetch(() => new Response(JSON.stringify({ error: { message: "this model does not support tools" } }), { status: 400 }));
  try {
    await assert.rejects(
      chatWithTools({ provider: "deepseek", apiKey: "k", model: "m", system: "s", history: [{ role: "user", text: "q" }], tools: [] }),
      (e: unknown) => e instanceof ModelCallError && /tool-capable/.test(e.message) && !e.retryable,
    );
  } finally {
    stub.restore();
  }
});

test("no key is a clear error before any request", async () => {
  await assert.rejects(
    chatWithTools({ provider: "openai", apiKey: "", model: "m", system: "s", history: [], tools: [] }),
    /no AI key configured/,
  );
});
