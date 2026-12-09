import "server-only";
// Everything the assistant's route does, between the session and the agent loop.
//
// Who may do what is the same answer the rest of the app gives:
//
//   • the chat spends AI credits, so it needs the `spend` capability — the same line every
//     Generate button is drawn behind. A member without it gets no button, rather than a button
//     that fails.
//   • a tool runs with the signed-in person's role. The registry's own gate (tokenScope.refusal)
//     is applied to the session exactly as it is applied to a token sent in a header, so the
//     assistant and the external MCP can never disagree about what a role may call. Tools the
//     person may not call are left out of the model's list altogether.
//   • tools read and write the workspace owner's data, as every route does for a member.
//   • chats are the member's own: stored under the actor, never under the owner.
//
// One model turn per request (agent.ts). Two requests on the same chat at once would interleave
// their turns, so a chat is locked for the length of a request.

import { findTool, MCP_TOOLS } from "@/lib/mcp/tools";
import { refusal, type TokenGrant } from "@/lib/mcp/tokenScope";
import { resolveAiCreds, type AiCreds } from "@/lib/mcp/shared";
import { can, capabilitiesOf } from "@/lib/team/roles";
import type { WorkspaceContext } from "@/lib/team/workspace";
import { chatWithTools } from "@/lib/llmTools";
import { currentCallContext, withCallContext } from "@/lib/providerLog/context";
import { defaultModelFor, ollamaChatModel } from "@/lib/providerDefaults";
import {
  applyUserMessage, confirmHeld, newChat, normalizeLang, step, viewState,
  type AgentDeps, type AssistantContext, type AssistantState, type AssistantTurn,
} from "./agent";
import * as store from "./store";
import { resolvePage } from "./pageContext";
import { buildGreeting, type Greeting } from "./greeting";
import { isAssistantEnabled, setAssistantEnabled } from "./settings";
import type { ToolLike } from "./toolPolicy";

/** The session stands in for the person's main token sent in a header: their full capabilities. */
const SESSION_GRANT: TokenGrant = { kind: "header" };

/** A request the route must answer with a status of its own. */
export class AssistantError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = "AssistantError";
  }
}

// ─── Who sees the assistant ─────────────────────────────────────────────────────

export interface AssistantStatus {
  /** The owner's switch for the whole instance. */
  enabled: boolean;
  /** Whether this person may chat at all: the chat spends AI credits. */
  allowed: boolean;
  /** Whether a provider and model resolve for the "assistant" slot. */
  configured: boolean;
  /** False on a database that has not run `prisma db push` since the table was added. */
  ready: boolean;
  provider: string;
  model: string;
  /** Whether this person may flip the instance switch. */
  canToggle: boolean;
}

/** The per-task slot every other AI surface uses (lib/seo/aiTasks.ts → "assistant"). */
export const ASSISTANT_TASK = "assistant";

/** Resolved credentials with the model filled in — what is sent to the provider, or would be. */
export interface AssistantCreds extends AiCreds {
  model: string;
  configured: boolean;
}

async function assistantCreds(ownerId: string): Promise<AssistantCreds> {
  const creds = await resolveAiCreds(ownerId, {}, ASSISTANT_TASK);
  const model: string = (creds.model || "").trim()
    || (creds.aiProvider === "ollama" ? ollamaChatModel(undefined, creds.aiApiKey, creds.aiBaseUrl) : defaultModelFor(creds.aiProvider));
  const key = (creds.aiApiKey || "").trim();
  // Custom endpoints and a local Ollama are the two keyless targets lib/llm.ts dials.
  const configured = !!model && (!!key || creds.aiProvider === "ollama" || creds.aiProvider === "custom");
  return { ...creds, model, configured };
}

export async function assistantStatus(ws: WorkspaceContext): Promise<AssistantStatus> {
  const [enabled, creds, ready] = await Promise.all([
    isAssistantEnabled(), assistantCreds(ws.ownerId), store.chatsReady(),
  ]);
  return {
    enabled,
    allowed: can(ws, "spend"),
    configured: creds.configured,
    ready,
    provider: creds.aiProvider,
    model: creds.model,
    canToggle: can(ws, "manageInstance"),
  };
}

export async function setEnabled(ws: WorkspaceContext, on: unknown): Promise<AssistantStatus> {
  if (!can(ws, "manageInstance")) throw new AssistantError("forbidden: manageInstance", 403);
  if (typeof on !== "boolean") throw new AssistantError("bad_request: enabled must be true or false", 400);
  await setAssistantEnabled(on);
  return assistantStatus(ws);
}

// ─── Tools and the model ────────────────────────────────────────────────────────

/** Registry tools this person may call, by the rule the external MCP applies to their token. */
function visibleTools(ws: WorkspaceContext): ToolLike[] {
  // The same fallback can() makes: a context built from a role alone has the role's own capabilities.
  const capabilities = ws.capabilities ?? capabilitiesOf(ws.role);
  return MCP_TOOLS.filter(t => !refusal(t.name, t, ws.role, capabilities, SESSION_GRANT)) as ToolLike[];
}

async function requireCreds(ws: WorkspaceContext): Promise<AssistantCreds> {
  const creds = await assistantCreds(ws.ownerId);
  if (!creds.configured) {
    throw new AssistantError("not_configured: no AI provider or model resolves for the assistant — add a key in Settings → AI Models", 400);
  }
  return creds;
}

function depsFor(ws: WorkspaceContext, creds: AiCreds): AgentDeps {
  const tools = visibleTools(ws);
  // The session's call context (who, and whether bodies are kept), with the feature named, so the
  // provider log says which calls the chat made — its own and those of the tools it ran.
  const asAssistant = <T>(fn: () => Promise<T>): Promise<T> =>
    withCallContext({ ...currentCallContext(), userId: ws.ownerId, feature: ASSISTANT_TASK }, fn);
  return {
    tools,
    callModel: input => asAssistant(() => chatWithTools({
      provider: creds.aiProvider, apiKey: creds.aiApiKey, model: creds.model, baseUrl: creds.aiBaseUrl,
      system: input.system, history: input.history, tools: input.tools,
    })),
    runTool: async (name, args) => {
      const tool = findTool(name);
      if (!tool) throw new Error(`Unknown tool: ${name}`);
      return asAssistant(() => tool.handler(ws.ownerId, args));
    },
  };
}

const contextOf = (lang: string, ws: WorkspaceContext, page: Awaited<ReturnType<typeof resolvePage>>): AssistantContext =>
  ({ lang: normalizeLang(lang), role: ws.role, page, now: new Date() });

// ─── One chat, one request at a time ────────────────────────────────────────────

const busy = new Set<string>();

async function oneAtATime<T>(key: string, fn: () => Promise<T>): Promise<T> {
  if (busy.has(key)) throw new AssistantError("busy: this chat is already answering — wait for it to finish", 409);
  busy.add(key);
  try {
    return await fn();
  } finally {
    busy.delete(key);
  }
}

async function load(ws: WorkspaceContext, chatId: unknown): Promise<store.StoredChat> {
  const id = String(chatId ?? "");
  const stored = id ? await store.loadChat(ws.actorId, id) : null;
  if (!stored) throw new AssistantError("chat_not_found", 404);
  return stored;
}

// ─── What the route calls ───────────────────────────────────────────────────────

export async function greeting(ws: WorkspaceContext): Promise<Greeting> {
  return buildGreeting(ws.ownerId);
}

export const listChats = (ws: WorkspaceContext) => store.listChats(ws.actorId);

export async function getChat(ws: WorkspaceContext, chatId: unknown): Promise<AssistantState> {
  const stored = await load(ws, chatId);
  return viewState(stored.chat, stored.chat.pending.length ? "confirm" : "done");
}

export async function removeChat(ws: WorkspaceContext, chatId: unknown): Promise<void> {
  const stored = await load(ws, chatId);
  if (!(await store.deleteChat(ws.actorId, stored.chat.id))) throw new AssistantError("chat_not_deleted", 500);
}

/** The user's message and the first model turn. Creates the chat when there is none. */
export async function sendMessage(
  ws: WorkspaceContext, chatId: unknown, message: unknown, lang: unknown, page: unknown,
): Promise<AssistantState> {
  const text = String(message ?? "").trim();
  if (!text) throw new AssistantError("empty_message", 400);
  const creds = await requireCreds(ws);
  const deps = depsFor(ws, creds);

  if (chatId) {
    return oneAtATime(String(chatId), async () => {
      const stored = await load(ws, chatId);
      applyUserMessage(stored.chat, text);
      const context = { lang: normalizeLang(lang), page: await resolvePage(ws.ownerId, page) };
      const result = await step(stored.chat, contextOf(context.lang, ws, context.page), deps);
      await store.saveChat(ws.actorId, stored.chat, context);
      return viewState(stored.chat, result.status, result.error);
    });
  }

  // Two tabs of the same person sending a first message at once must not race for one new row.
  return oneAtATime(`new:${ws.actorId}`, async () => {
    const created = await store.createChat(ws.actorId, newChat("", text).title);
    if (!created) throw new AssistantError("db_update_needed: the assistant's table is missing — run `npx prisma db push`", 503);
    const chat = newChat(created.chat.id, text);
    applyUserMessage(chat, text);
    const context = { lang: normalizeLang(lang), page: await resolvePage(ws.ownerId, page) };
    const result = await step(chat, contextOf(context.lang, ws, context.page), deps);
    await store.saveChat(ws.actorId, chat, context);
    return viewState(chat, result.status, result.error);
  });
}

/** The next model turn of a run the browser was told to continue. */
export async function stepChat(ws: WorkspaceContext, chatId: unknown): Promise<AssistantState> {
  return oneAtATime(String(chatId ?? ""), async () => {
    const stored = await load(ws, chatId);
    // A finished run needs no model call — and must not fail on a key that has since been removed.
    const last: AssistantTurn | undefined = stored.chat.messages[stored.chat.messages.length - 1];
    if (!stored.chat.pending.length && (!last || (last.role === "assistant" && !last.toolCalls.length))) {
      return viewState(stored.chat, "done");
    }
    const deps = depsFor(ws, await requireCreds(ws));
    const result = await step(stored.chat, contextOf(stored.context.lang, ws, stored.context.page), deps);
    if (result.changed) await store.saveChat(ws.actorId, stored.chat, stored.context);
    return viewState(stored.chat, result.status, result.error);
  });
}

/** The user's answer to the held calls. */
export async function confirmChat(ws: WorkspaceContext, chatId: unknown, approve: unknown, skip: unknown): Promise<AssistantState> {
  if (typeof approve !== "boolean") throw new AssistantError("bad_request: approve must be true or false", 400);
  const skipIds = Array.isArray(skip) ? skip.map(String) : [];
  return oneAtATime(String(chatId ?? ""), async () => {
    // Loaded under the lock: a second click on Run finds nothing pending and runs nothing twice.
    const stored = await load(ws, chatId);
    if (!stored.chat.pending.length) return viewState(stored.chat, "done");
    const deps = depsFor(ws, await requireCreds(ws));
    await confirmHeld(stored.chat, approve, skipIds, deps);
    await store.saveChat(ws.actorId, stored.chat, stored.context);
    // The model has results to read — for a decline, the fact that nothing was done.
    return viewState(stored.chat, "continue");
  });
}
