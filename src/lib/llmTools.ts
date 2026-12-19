// Conversation client with tool calling — the one place the built-in assistant talks to a model.
//
// lib/llm.ts answers one question — "here is a prompt, give me the text" — and every generation
// pipeline in the app goes through it. An assistant needs the other thing a chat model does: a
// multi-turn conversation in which the model asks for tools. That is a different request shape on
// every wire format, so it lives here and shares llm.ts's endpoint tables, error wording, per-key
// gate and provider log instead of forking them (llmTools.test.ts pins that both clients dial the
// same URL for every provider, so a URL changed in one file and not the other fails a test).
//
// Four wire formats cover the twelve providers:
//   openai    — Chat Completions with `tools`: OpenAI, OpenRouter, DeepSeek, Qwen, Z.AI's general
//               endpoint, Cheaper Inference, Kimi, custom endpoints and Ollama.
//   anthropic — Messages API with `tools`: Anthropic and its proxies, and Z.AI's Coding endpoint
//               (a base URL ending in /api/anthropic, same rule as llm.ts).
//   gemini    — generateContent with `functionDeclarations`.
//   kie       — the Responses API (`function_call` items), which kie's Codex endpoint speaks.
//
// A conversation is a list of turns in one neutral shape:
//   { role: "user", text }
//   { role: "assistant", text, toolCalls: [{ id, name, args }] }
//   { role: "tool", id, name, content }
// and chatWithTools() returns one assistant turn in that same shape, so the agent
// (lib/assistant/agent.ts) never sees a provider difference.

import { defaultModelFor, ollamaChatModel, ollamaEndpoint, OMNIROUTE_LOCAL_BASE_URL } from "@/lib/providerDefaults";
import { loggedFetch, type CallHandle } from "@/lib/providerLog/log";
import { usageFrom, type Usage } from "@/lib/providerLog/tokens";
import {
  acquireKeySlot, anthropicRoot, extractErrorDetail, isQuotaExhausted, isRateLimited, keyOf,
  noteRateLimited, releaseKeySlot, zaiAnthropicShape, zaiRoot,
} from "./llm";

export type Json = Record<string, unknown>;

/** What the model is told about one tool: the compact shape every wire format is built from. */
export interface ToolDef {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface ToolCall {
  /** Ours, not the provider's: stable across steps, and what the tool turn refers back to. */
  id: string;
  name: string;
  args: Json;
  /**
   * Gemini's thought signature on a function call. Gemini 3 rejects a history whose function
   * calls come back without the signature they were issued with, so it is kept with the call.
   */
  signature?: string;
}

export type ChatTurn =
  | { role: "user"; text: string }
  | { role: "assistant"; text: string; toolCalls?: ToolCall[] }
  | { role: "tool"; id: string; name: string; content: string };

export interface ModelReply {
  text: string;
  toolCalls: ToolCall[];
  usage: Usage;
  finishReason: string | null;
}

export type Wire = "openai" | "anthropic" | "gemini" | "kie";

/** Which of the four request shapes a provider speaks. */
export function wireFor(provider: string, baseUrl?: string): Wire {
  if (provider === "anthropic") return "anthropic";
  if (provider === "zai" && zaiAnthropicShape(baseUrl)) return "anthropic";
  if (provider === "gemini") return "gemini";
  if (provider === "kie") return "kie";
  return "openai";
}

export interface ChatRequest {
  provider: string;
  apiKey: string;
  model?: string;
  baseUrl?: string;
  system: string;
  history: ChatTurn[];
  tools: ToolDef[];
  maxTokens?: number;
  /** Per model call. A turn is one decision, not an article — the default leaves room for a slow provider. */
  timeoutMs?: number;
}

/** A failed model call, with whether doing the same thing again could plausibly work. */
export class ModelCallError extends Error {
  constructor(message: string, readonly retryable: boolean) {
    super(message);
    this.name = "ModelCallError";
  }
}

// ─── Where each provider is called ──────────────────────────────────────────────
//
// The same URLs and headers fetchLLMOnce dials, restated because that function builds its body
// around a single prompt and cannot carry a conversation. endpointFor is exported so the test can
// hold the two tables together.

export interface Target {
  url: string;
  headers: Record<string, string>;
  /** GPT-5-era OpenAI rejects the legacy `max_tokens`; everyone else in the family wants it. */
  tokenParam: "max_tokens" | "max_completion_tokens";
}

export function endpointFor(provider: string, apiKey: string, baseUrl: string | undefined, model: string): Target {
  const json = { "Content-Type": "application/json" };
  if (provider === "anthropic" || (provider === "zai" && zaiAnthropicShape(baseUrl))) {
    // Proxies REQUIRE Authorization: Bearer; x-api-key stays in both modes (see fetchLLMOnce).
    const proxy = provider === "anthropic" ? anthropicRoot(baseUrl) : null;
    const root = provider === "zai" ? zaiRoot(baseUrl) : proxy ? proxy.root : "https://api.anthropic.com";
    return {
      url: `${root}/v1/messages`,
      headers: {
        ...(proxy?.proxied ? { Authorization: `Bearer ${apiKey}` } : {}),
        "x-api-key": apiKey, "anthropic-version": "2023-06-01", ...json,
      },
      tokenParam: "max_tokens",
    };
  }
  if (provider === "gemini") {
    const root = (baseUrl || "").trim().replace(/\/+$/, "") || "https://generativelanguage.googleapis.com";
    return {
      // Gemini's key travels in the query, as in llm.ts; the provider log strips the query from the endpoint.
      url: `${root}/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`,
      headers: { ...json },
      tokenParam: "max_tokens",
    };
  }
  if (provider === "kie") {
    const root = (baseUrl || "https://api.kie.ai").replace(/\/+$/, "");
    return { url: `${root}/codex/v1/responses`, headers: { Authorization: `Bearer ${apiKey}`, ...json }, tokenParam: "max_tokens" };
  }
  // The OpenAI-compatible family.
  const chatUrl = (b: string) => (/\/chat\/completions$/.test(b) ? b : `${b}/chat/completions`);
  let url = "https://api.openai.com/v1/chat/completions";
  if (provider === "deepseek") url = "https://api.deepseek.com/chat/completions";
  if (provider === "qwen") url = "https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions";
  if (provider === "zai") url = `${zaiRoot(baseUrl)}/chat/completions`;
  if (provider === "openrouter") url = "https://openrouter.ai/api/v1/chat/completions";
  if (provider === "cheaperinference") url = `${(baseUrl || "https://api.cheaperinference.com/v1").replace(/\/+$/, "")}/chat/completions`;
  if (provider === "omniroute") url = `${(baseUrl || OMNIROUTE_LOCAL_BASE_URL).replace(/\/+$/, "")}/chat/completions`;
  if (provider === "kimi") url = `${(baseUrl || "https://api.moonshot.ai/v1").replace(/\/+$/, "")}/chat/completions`;
  if (provider === "custom" || provider === "ollama") {
    const root = (provider === "ollama" ? ollamaEndpoint(apiKey, baseUrl) : (baseUrl || "")).replace(/\/+$/, "");
    url = root ? chatUrl(root) : "";
  }
  if (provider !== "zai" && provider !== "custom" && provider !== "ollama" && baseUrl) {
    const b = baseUrl.trim().replace(/\/+$/, "");
    if (b) url = chatUrl(b);
  }
  return {
    url,
    // An empty key must not become a literal "Bearer " header: custom endpoints and a local
    // Ollama daemon are called without one.
    headers: { ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}), ...json },
    tokenParam: provider === "openai" ? "max_completion_tokens" : "max_tokens",
  };
}

// ─── Request bodies ─────────────────────────────────────────────────────────────

const argsJson = (args: Json | undefined): string => JSON.stringify(args && Object.keys(args).length ? args : {});
const hasArgs = (args: Json | undefined): boolean => !!args && Object.keys(args).length > 0;
const say = (s: string): boolean => s.trim() !== "";

/** Anthropic's own limit on a tool description. */
const ANTHROPIC_DESCRIPTION_MAX = 1024;
const clip = (s: string, max: number): string => (s.length <= max ? s : `${s.slice(0, max - 1).trimEnd()}…`);

/**
 * The properties of the tools the current turn is allowed to call, as ids. Every wire format but
 * OpenAI's is strict about a tool result that answers nothing, so a history trimmed to its last
 * entries must not carry one in.
 */
function calledIds(history: ChatTurn[]): Set<string> {
  const ids = new Set<string>();
  for (const t of history) if (t.role === "assistant") for (const c of t.toolCalls ?? []) ids.add(c.id);
  return ids;
}

export function openAiMessages(system: string, history: ChatTurn[]): Record<string, unknown>[] {
  const messages: Record<string, unknown>[] = [{ role: "system", content: system }];
  for (const t of history) {
    if (t.role === "user") messages.push({ role: "user", content: t.text });
    else if (t.role === "assistant") {
      // An empty string rather than null: every server in this family accepts it, and some
      // (Qwen's compatible mode) reject null beside tool_calls.
      const m: Record<string, unknown> = { role: "assistant", content: t.text || "" };
      if (t.toolCalls?.length) {
        m.tool_calls = t.toolCalls.map(c => ({ id: c.id, type: "function", function: { name: c.name, arguments: argsJson(c.args) } }));
      }
      messages.push(m);
    } else messages.push({ role: "tool", tool_call_id: t.id, content: t.content });
  }
  return messages;
}

/** The Messages API wants strictly alternating roles, so runs of one role are merged. */
export function anthropicMessages(history: ChatTurn[]): { role: "user" | "assistant"; content: Record<string, unknown>[] }[] {
  const messages: { role: "user" | "assistant"; content: Record<string, unknown>[] }[] = [];
  const push = (role: "user" | "assistant", block: Record<string, unknown>) => {
    const last = messages[messages.length - 1];
    if (last && last.role === role) last.content.push(block);
    else messages.push({ role, content: [block] });
  };
  const known = calledIds(history);
  for (const t of history) {
    if (t.role === "user") {
      if (say(t.text)) push("user", { type: "text", text: t.text });
    } else if (t.role === "assistant") {
      if (say(t.text)) push("assistant", { type: "text", text: t.text });
      for (const c of t.toolCalls ?? []) push("assistant", { type: "tool_use", id: c.id, name: c.name, input: hasArgs(c.args) ? c.args : {} });
    } else if (known.has(t.id)) {
      push("user", { type: "tool_result", tool_use_id: t.id, content: t.content });
    }
  }
  return messages;
}

/**
 * A tool result as Gemini wants it: `response` is an object, so a result that is not JSON is
 * wrapped rather than stringified twice.
 */
function geminiResult(content: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(content) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
  } catch { /* not JSON */ }
  return { result: content };
}

/** Gemini pairs a result to its call by function NAME and order — it has no call ids. */
export function geminiContents(history: ChatTurn[]): Record<string, unknown>[] {
  const contents: Record<string, unknown>[] = [];
  const known = calledIds(history);
  for (const t of history) {
    if (t.role === "user") contents.push({ role: "user", parts: [{ text: t.text }] });
    else if (t.role === "assistant") {
      const parts: Record<string, unknown>[] = [];
      if (say(t.text)) parts.push({ text: t.text });
      for (const c of t.toolCalls ?? []) {
        parts.push({ functionCall: { name: c.name, args: hasArgs(c.args) ? c.args : {} }, ...(c.signature ? { thoughtSignature: c.signature } : {}) });
      }
      if (parts.length) contents.push({ role: "model", parts });
    } else if (known.has(t.id)) {
      const part = { functionResponse: { name: t.name, response: geminiResult(t.content) } };
      // Results of one model turn belong to one user turn, in the order the calls were made.
      const last = contents[contents.length - 1];
      const lastParts = (last?.parts as Record<string, unknown>[] | undefined) ?? [];
      if (last && last.role === "user" && lastParts.some(p => "functionResponse" in p)) lastParts.push(part);
      else contents.push({ role: "user", parts: [part] });
    }
  }
  return contents;
}

/**
 * A parameter schema in the subset Gemini's function declarations accept: an object type needs
 * at least one property (a tool without parameters is declared without `parameters` at all),
 * enum values are strings, and `oneOf` is spelled `anyOf`.
 */
export function geminiSchema(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(geminiSchema);
  if (!node || typeof node !== "object") return node;
  const src = node as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(src)) {
    if (key === "oneOf") out.anyOf = geminiSchema(value);
    else if (key === "enum" && Array.isArray(value)) out.enum = value.map(String);
    else if (key === "properties" && value && typeof value === "object") {
      const props = Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, geminiSchema(v)]));
      if (Object.keys(props).length) out.properties = props;
    } else out[key] = geminiSchema(value);
  }
  if (Array.isArray(out.enum)) out.type = "string";
  // An object left with no properties is declared without the empty map, and without a
  // `required` that would point into it.
  if (out.type === "object" && !out.properties) delete out.required;
  return out;
}

/** One function declaration for Gemini. */
export function geminiDeclaration(t: ToolDef): Record<string, unknown> {
  const params = geminiSchema(t.parameters) as Record<string, unknown>;
  return { name: t.name, description: t.description, ...(params.properties ? { parameters: params } : {}) };
}

export function kieInput(history: ChatTurn[]): Record<string, unknown>[] {
  const input: Record<string, unknown>[] = [];
  const known = calledIds(history);
  for (const t of history) {
    if (t.role === "user") input.push({ role: "user", content: [{ type: "input_text", text: t.text }] });
    else if (t.role === "assistant") {
      if (say(t.text)) input.push({ role: "assistant", content: [{ type: "output_text", text: t.text }] });
      for (const c of t.toolCalls ?? []) input.push({ type: "function_call", call_id: c.id, name: c.name, arguments: argsJson(c.args) });
    } else if (known.has(t.id)) input.push({ type: "function_call_output", call_id: t.id, output: t.content });
  }
  return input;
}

// ─── Parsing replies ────────────────────────────────────────────────────────────

const newId = (): string => `call_${Math.random().toString(36).slice(2, 10)}`;

function parseArgs(raw: unknown): Json {
  if (typeof raw === "string") {
    try {
      const v = JSON.parse(raw) as unknown;
      return v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : {};
    } catch { return {}; }
  }
  return raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Json) : {};
}

interface OpenAiToolResponse {
  choices?: { finish_reason?: string; message?: { content?: unknown; tool_calls?: { id?: string; function?: { name?: string; arguments?: unknown } }[] } }[];
}

/** OpenAI-compatible: `message.tool_calls`, and content that may be a string or an array of parts. */
export function parseOpenAi(data: unknown): Omit<ModelReply, "usage"> {
  const d = data as OpenAiToolResponse | null;
  const choice = d?.choices?.[0];
  const msg = choice?.message;
  const c = msg?.content;
  const text = typeof c === "string" ? c
    : Array.isArray(c) ? c.map(p => (typeof p === "string" ? p : typeof (p as { text?: unknown })?.text === "string" ? String((p as { text: string }).text) : "")).join("")
    : "";
  const toolCalls = (msg?.tool_calls ?? []).map(tc => ({
    // Servers that omit the id would leave a tool turn with nothing to answer.
    id: tc.id || newId(),
    name: String(tc.function?.name ?? ""),
    args: parseArgs(tc.function?.arguments),
  }));
  return { text, toolCalls, finishReason: choice?.finish_reason ?? null };
}

interface AnthropicToolResponse {
  content?: { type?: string; text?: string; id?: string; name?: string; input?: unknown }[];
  stop_reason?: string;
}

export function parseAnthropic(data: unknown): Omit<ModelReply, "usage"> {
  const d = data as AnthropicToolResponse | null;
  let text = "";
  const toolCalls: ToolCall[] = [];
  for (const b of d?.content ?? []) {
    if (b?.type === "text" && typeof b.text === "string") text += b.text;
    else if (b?.type === "tool_use") toolCalls.push({ id: b.id || newId(), name: String(b.name ?? ""), args: parseArgs(b.input) });
  }
  return { text, toolCalls, finishReason: d?.stop_reason ?? null };
}

interface GeminiToolResponse {
  candidates?: { content?: { parts?: ({ text?: string; thought?: boolean; thoughtSignature?: string; functionCall?: { name?: string; args?: unknown } } | null)[] }; finishReason?: string }[];
  promptFeedback?: { blockReason?: string };
}

export function parseGemini(data: unknown): Omit<ModelReply, "usage"> {
  const d = data as GeminiToolResponse | null;
  let text = "";
  const toolCalls: ToolCall[] = [];
  for (const p of d?.candidates?.[0]?.content?.parts ?? []) {
    // Thinking models return their reasoning in parts flagged `thought`; the answer is the rest.
    if (!p || p.thought) continue;
    if (typeof p.text === "string" && !p.functionCall) text += p.text;
    else if (p.functionCall) {
      toolCalls.push({
        id: newId(), name: String(p.functionCall.name ?? ""), args: parseArgs(p.functionCall.args),
        ...(typeof p.thoughtSignature === "string" && p.thoughtSignature ? { signature: p.thoughtSignature } : {}),
      });
    }
  }
  const finish = d?.candidates?.[0]?.finishReason ?? d?.promptFeedback?.blockReason ?? null;
  return { text, toolCalls, finishReason: finish ?? null };
}

interface KieToolResponse {
  output?: { type?: string; content?: { type?: string; text?: string }[]; call_id?: string; name?: string; arguments?: unknown }[];
  output_text?: string;
  status?: string;
  incomplete_details?: { reason?: string };
}

export function parseKie(data: unknown): Omit<ModelReply, "usage"> {
  const d = data as KieToolResponse | null;
  let text = "";
  const toolCalls: ToolCall[] = [];
  for (const item of d?.output ?? []) {
    if (item?.type === "message") {
      for (const part of item.content ?? []) if (part?.text) text += part.text;
    } else if (item?.type === "function_call") {
      toolCalls.push({ id: item.call_id || newId(), name: String(item.name ?? ""), args: parseArgs(item.arguments) });
    }
  }
  if (!text && typeof d?.output_text === "string") text = d.output_text;
  const finish = d?.status === "incomplete" ? (d.incomplete_details?.reason ?? "incomplete") : d?.status ?? null;
  return { text, toolCalls, finishReason: finish ?? null };
}

// ─── One call ───────────────────────────────────────────────────────────────────

interface CallOutcome {
  ok: boolean;
  reply?: ModelReply;
  retryable: boolean;
  error: string;
}

/** What a 200 with neither text nor a tool call means — the same diagnoses llm.ts reports. */
function emptyReplyDetail(provider: string, finish: string | null, data: unknown): string {
  const d = data as { choices?: { message?: { refusal?: string } }[]; promptFeedback?: { blockReason?: string } } | null;
  const refusal = d?.choices?.[0]?.message?.refusal;
  const blocked = d?.promptFeedback?.blockReason;
  const why = /^(length|max_tokens)$/i.test(finish ?? "")
    ? "the token limit was reached before any answer was produced"
    : blocked || finish === "content_filter"
      ? `the provider's safety filter blocked it (${blocked ?? finish})`
      : refusal
        ? `the model refused: ${String(refusal).slice(0, 160)}`
        : "the response contained neither text nor a tool call";
  return `${provider}: empty completion — ${why}${finish ? ` [finish_reason: ${finish}]` : ""}`;
}

interface SendCtx { provider: string; model: string; attempt: number; }

/** One HTTP request with its provider-log row. Returns the parsed body, or the failure text. */
async function sendJson(
  url: string, headers: Record<string, string>, body: unknown, ctx: SendCtx, signal: AbortSignal,
): Promise<{ ok: true; data: unknown } | { ok: false; status: number; bodyText: string; error: string }> {
  if (!url) return { ok: false, status: 0, bodyText: "", error: `${ctx.provider}: no baseUrl configured` };
  let res: Response;
  let call: CallHandle;
  try {
    ({ res, call } = await loggedFetch(url, { method: "POST", signal, headers, body: JSON.stringify(body) }, ctx));
  } catch (e) {
    return { ok: false, status: 0, bodyText: "", error: signal.aborted ? `${ctx.provider}: request timed out` : `${ctx.provider}: ${String((e as Error)?.message ?? e)}`.slice(0, 300) };
  }
  if (!res.ok) {
    const bodyText = await res.text().catch(() => "");
    console.error("[LLM tools]", ctx.provider, res.status, bodyText.slice(0, 500));
    const error = extractErrorDetail(ctx.provider, res.status, bodyText);
    call.finish({ error, responseBody: bodyText });
    return { ok: false, status: res.status, bodyText, error };
  }
  let data: unknown;
  try { data = await res.json(); } catch (e) {
    const error = `${ctx.provider}: the response was not JSON (${String((e as Error)?.message ?? e)})`;
    call.finish({ error });
    return { ok: false, status: res.status, bodyText: "", error };
  }
  call.finish({ ...usageFrom(ctx.provider, data), model: ctx.model, responseBody: data });
  return { ok: true, data };
}

const RETRY_MS = 1_500;

export async function chatWithTools(o: ChatRequest): Promise<ModelReply> {
  const provider = o.provider;
  const apiKey = (o.apiKey || "").trim();
  // Same default as fetchLLMOnce: Ollama's is target-dependent (Cloud has a catalogue, a local
  // daemon has whatever was pulled), every other provider has one table entry.
  const model = (o.model || "").trim()
    || (provider === "ollama" ? ollamaChatModel(undefined, apiKey, o.baseUrl) : defaultModelFor(provider));
  if (!model) throw new ModelCallError(`${provider}: no model configured — pick one in Settings`, false);
  if (!apiKey && provider !== "custom" && provider !== "ollama") {
    throw new ModelCallError(`no AI key configured for ${provider} — add one in Settings → AI Models`, false);
  }

  // Two attempts: enough for a dropped connection or a gateway blip, short enough for a chat the
  // person is sitting in front of. A rate limit is not retried — the key is already busy and the
  // shared cooldown is what protects it — it is reported, with the fix in the user's hands.
  const attempts = 2;
  for (let attempt = 1; ; attempt++) {
    const key = keyOf(provider, apiKey);
    await acquireKeySlot(key);
    let outcome: CallOutcome;
    try {
      outcome = await callOnce(o, model, apiKey, attempt);
    } finally {
      releaseKeySlot(key);
    }
    if (outcome.ok) return outcome.reply!;
    if (!outcome.retryable || attempt >= attempts) throw new ModelCallError(outcome.error, outcome.retryable);
    await new Promise(r => setTimeout(r, RETRY_MS + Math.floor(Math.random() * 500)));
  }
}

async function callOnce(o: ChatRequest, model: string, apiKey: string, attempt: number): Promise<CallOutcome> {
  const { provider, baseUrl } = o;
  const wire = wireFor(provider, baseUrl);
  const target = endpointFor(provider, apiKey, baseUrl, model);
  const ctx: SendCtx = { provider, model, attempt };
  // A ceiling, not a charge. Reasoning models pay for their hidden tokens out of it, so the two
  // that reason by default get more; everyone else is inside the output maximum of the smallest
  // model the family still serves.
  const maxTokens = o.maxTokens ?? (wire === "kie" || provider === "openai" ? 16_384 : 8_192);
  const toolDefs = o.tools ?? [];

  // The body, with and without the optional switches no wire format guarantees: built as a
  // function of `extras` so the retry below is the same body minus one field, not a second copy.
  const build = (extras: boolean): Record<string, unknown> => {
    switch (wire) {
      case "anthropic":
        return {
          model, max_tokens: maxTokens, system: o.system, messages: anthropicMessages(o.history),
          ...(toolDefs.length ? {
            tools: toolDefs.map((t, i) => ({
              name: t.name, description: clip(t.description, ANTHROPIC_DESCRIPTION_MAX), input_schema: t.parameters,
              // Prompt caching is opt-in here, and the tool list is the one part of every turn
              // that is byte-identical — on the last tool it covers system + tools for the whole chat.
              ...(extras && i === toolDefs.length - 1 ? { cache_control: { type: "ephemeral" } } : {}),
            })),
            tool_choice: { type: "auto" },
          } : {}),
          // GLM thinks by default and the reasoning comes out of max_tokens (see llm.ts).
          ...(extras && provider === "zai" ? { thinking: { type: "disabled" } } : {}),
        };
      case "gemini":
        return {
          systemInstruction: { parts: [{ text: o.system }] },
          contents: geminiContents(o.history),
          ...(toolDefs.length ? { tools: [{ functionDeclarations: toolDefs.map(geminiDeclaration) }] } : {}),
          generationConfig: { maxOutputTokens: maxTokens },
        };
      case "kie":
        return {
          model, stream: false, instructions: o.system, input: kieInput(o.history),
          ...(toolDefs.length ? {
            tools: toolDefs.map(t => ({ type: "function", name: t.name, description: t.description, parameters: t.parameters })),
            tool_choice: "auto",
          } : {}),
          // A tool decision wants the cheapest effort; the budget above is sized for it.
          reasoning: { effort: "low" },
          max_output_tokens: maxTokens,
        };
      default:
        return {
          model, [target.tokenParam]: maxTokens, messages: openAiMessages(o.system, o.history),
          ...(toolDefs.length ? {
            tools: toolDefs.map(t => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.parameters } })),
            tool_choice: "auto",
          } : {}),
          ...(extras && provider === "zai" ? { thinking: { type: "disabled" } } : {}),
          // Half of OpenRouter's catalogue reasons by default and bills it against max_tokens.
          ...(extras && provider === "openrouter" ? { reasoning: { enabled: false } } : {}),
        };
    }
  };

  // A server that rejects one of those switches says so in a 400; the same request without it is
  // the documented behaviour in llm.ts and is sent once, rather than failing the turn.
  const rejectsExtras = (r: { ok: false; status: number; bodyText: string }): boolean =>
    r.status === 400
    && (wire === "anthropic" ? /cache/i.test(r.bodyText)
      : provider === "zai" ? /thinking/i.test(r.bodyText)
        : provider === "openrouter" ? /reasoning/i.test(r.bodyText)
          : false);

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), o.timeoutMs ?? 50_000);
  try {
    let sent = await sendJson(target.url, target.headers, build(true), ctx, ctrl.signal);
    if (!sent.ok && rejectsExtras(sent)) {
      console.error(`[LLM tools] ${provider}: route rejected an optional switch — retrying without it`);
      sent = await sendJson(target.url, target.headers, build(false), ctx, ctrl.signal);
    }
    if (sent.ok) {
      const parsed = wire === "anthropic" ? parseAnthropic(sent.data)
        : wire === "gemini" ? parseGemini(sent.data)
          : wire === "kie" ? parseKie(sent.data)
          : parseOpenAi(sent.data);
      if (!parsed.text.trim() && !parsed.toolCalls.length) {
        const detail = emptyReplyDetail(provider, parsed.finishReason, sent.data);
        console.error("[LLM tools]", detail);
        return { ok: false, retryable: false, error: detail };
      }
      return { ok: true, reply: { ...parsed, usage: usageFrom(provider, sent.data) }, retryable: false, error: "" };
    }

    // A failure: said in a way the person in the chat can act on.
    const rateLimited = isRateLimited(sent.error);
    if (rateLimited) noteRateLimited(provider, apiKey);
    const timedOut = sent.status === 0 && ctrl.signal.aborted;
    const hint = rateLimited
      ? " — rate limit; wait a moment and retry"
      : isQuotaExhausted(sent.error)
        ? " — the account is out of balance or quota; retrying will not help"
        : sent.status === 401 || sent.status === 403
          ? " (check the API key)"
          : sent.status === 404
            ? " (check the base URL and the model name)"
            : sent.status === 400 && /tool|function/i.test(sent.bodyText)
              ? " (this model or endpoint does not seem to accept tool calling — pick a tool-capable model for the Assistant)"
              : "";
    // A dropped connection or a 5xx is worth one more attempt; a timeout has already cost the
    // person the better part of a minute, and a 4xx is the request's own fault.
    const retryable = !rateLimited && (sent.status === 0 ? !timedOut : sent.status === 408 || sent.status >= 500);
    return { ok: false, retryable, error: sent.error + hint };
  } finally {
    clearTimeout(timer);
  }
}
