import "server-only";
// Conversations with the assistant, one row each (model AssistantChat). The JSON columns are
// parsed here and nowhere else: whatever is in a row is validated on the way out, because a row
// written by an older build, or by hand, must not become a crash in the chat window.
import { dbAny } from "@/lib/prisma";
import type { ToolCall } from "@/lib/llmTools";
import { isObject, type AssistantChat, type AssistantTurn, type PendingCall, type ResolvedPage, type ToolStatus } from "./agent";

/** How far back the history list goes. Older chats stay in the database, only unlisted. */
export const CHAT_LIST_MAX = 50;

interface Row {
  id: string;
  userId: string;
  title: string;
  messages: string;
  pending: string;
  tools: string;
  context: string;
  steps: number;
  createdAt: Date;
  updatedAt: Date;
}

/** What a later step needs from the moment the message was sent: the language and the open page. */
export interface StoredContext {
  lang: string;
  page: ResolvedPage | null;
}

export interface StoredChat {
  chat: AssistantChat;
  context: StoredContext;
  createdAt: Date;
  updatedAt: Date;
}

const table = () => dbAny.assistantChat;

function parseArray(raw: unknown): unknown[] {
  try {
    const v = JSON.parse(String(raw ?? "[]")) as unknown;
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

const str = (v: unknown): string => (typeof v === "string" ? v : "");

function toTurn(v: unknown): AssistantTurn | null {
  if (!isObject(v)) return null;
  if (v.role === "user") return { role: "user", text: str(v.text) };
  if (v.role === "assistant") {
    const calls = Array.isArray(v.toolCalls)
      ? v.toolCalls.filter(isObject).map((c, i): ToolCall => ({
        id: str(c.id) || `c${i}`, name: str(c.name), args: isObject(c.args) ? c.args : {},
        // Gemini's thought signature must go back with the call on every later turn.
        ...(str(c.signature) ? { signature: str(c.signature) } : {}),
      }))
      : [];
    return { role: "assistant", text: str(v.text), toolCalls: calls, ...(v.notice === "step_limit" ? { notice: "step_limit" as const } : {}) };
  }
  if (v.role === "tool") {
    const status = v.status === "ok" || v.status === "declined" || v.status === "deferred" ? v.status : "error";
    return { role: "tool", id: str(v.id), name: str(v.name), content: str(v.content), status: status as ToolStatus };
  }
  return null;
}

function toPending(v: unknown): PendingCall | null {
  if (!isObject(v) || !str(v.id) || !str(v.name)) return null;
  return {
    id: str(v.id),
    name: str(v.name),
    args: isObject(v.args) ? v.args : {},
    paid: v.paid === true,
    danger: v.danger === true,
  };
}

function fromRow(row: Row): StoredChat {
  const parsedContext = (() => { try { return JSON.parse(row.context || "{}") as unknown; } catch { return {}; } })();
  const c = isObject(parsedContext) ? parsedContext : {};
  const page = isObject(c.page) ? { kind: str(c.page.kind), ...(c.page.name ? { name: str(c.page.name) } : {}), ...(c.page.tab ? { tab: str(c.page.tab) } : {}) } : null;
  const turnIds = new Set<string>();
  const messages: AssistantTurn[] = [];
  // An assistant turn must carry every call its results answer, and a result must answer a call
  // that is still in the history: a row that lost either half is cut back to the last clean turn.
  for (const raw of parseArray(row.messages)) {
    const turn = toTurn(raw);
    if (!turn) continue;
    if (turn.role === "assistant") for (const call of turn.toolCalls) turnIds.add(call.id);
    if (turn.role === "tool" && !turnIds.has(turn.id)) continue;
    messages.push(turn);
  }
  return {
    chat: {
      id: row.id,
      title: row.title || "…",
      messages,
      pending: parseArray(row.pending).map(toPending).filter((p): p is PendingCall => !!p),
      tools: parseArray(row.tools).filter((t): t is string => typeof t === "string"),
      steps: Number(row.steps) || 0,
    },
    context: { lang: str(c.lang) || "en", page },
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/** False on a database that has not run `prisma db push` since the table was added. */
export async function chatsReady(): Promise<boolean> {
  try {
    await table().findMany({ select: { id: true }, take: 1 });
    return true;
  } catch {
    return false;
  }
}

export async function listChats(userId: string): Promise<{ id: string; title: string; updatedAt: string }[]> {
  try {
    const rows = (await table().findMany({
      where: { userId }, select: { id: true, title: true, updatedAt: true },
      orderBy: [{ updatedAt: "desc" }, { id: "desc" }], take: CHAT_LIST_MAX,
    })) as Pick<Row, "id" | "title" | "updatedAt">[];
    return rows.map(r => ({ id: r.id, title: r.title || "…", updatedAt: new Date(r.updatedAt).toISOString() }));
  } catch {
    return [];
  }
}

export async function loadChat(userId: string, chatId: string): Promise<StoredChat | null> {
  let row: Row | null = null;
  try {
    row = (await table().findFirst({ where: { id: chatId, userId } })) as Row | null;
  } catch {
    return null;
  }
  return row ? fromRow(row) : null;
}

export async function createChat(userId: string, title: string): Promise<StoredChat | null> {
  try {
    const row = (await table().create({ data: { userId, title: title.slice(0, 80) } })) as Row;
    return fromRow(row);
  } catch {
    return null;
  }
}

export async function saveChat(userId: string, chat: AssistantChat, context: StoredContext): Promise<boolean> {
  try {
    const written = await table().updateMany({
      where: { id: chat.id, userId },
      data: {
        title: chat.title,
        messages: JSON.stringify(chat.messages),
        pending: JSON.stringify(chat.pending),
        tools: JSON.stringify(chat.tools),
        context: JSON.stringify({ lang: context.lang, page: context.page }),
        steps: chat.steps,
      },
    });
    return written.count > 0;
  } catch {
    return false;
  }
}

export async function deleteChat(userId: string, chatId: string): Promise<boolean> {
  try {
    return (await table().deleteMany({ where: { id: chatId, userId } })).count > 0;
  } catch {
    return false;
  }
}
