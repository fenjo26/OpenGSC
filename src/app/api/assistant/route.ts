import { NextResponse } from "next/server";
import { requireWorkspace } from "@/lib/team/workspace";
import {
  AssistantError, assistantStatus, confirmChat, getChat, greeting, listChats, removeChat, sendMessage, setEnabled, stepChat,
} from "@/lib/assistant/service";

// /api/assistant — the built-in chat assistant (src/lib/assistant).
//
// GET  ?action=status                 → whether this person sees the button, and why not if not
// GET  ?action=greeting               → the opening card's numbers (no model call)
// GET  ?action=chats                  → the person's chat list
// GET  ?action=chat&chat_id=…         → one chat as the window shows it
// POST { action: "send",   chat_id?, message, lang, page }   → a user message + the first model turn
// POST { action: "step",   chat_id }                         → the next model turn
// POST { action: "confirm", chat_id, approve, skip? }        → the user's answer to held calls
// POST { action: "delete", chat_id }
// POST { action: "settings", enabled }                      → the owner's instance switch
//
// Every turn is its own request, so none of them has to outlive a proxy's timeout; the browser
// repeats "step" while the status is "continue". The session is the credential: requireWorkspace
// applies the same capability check as every other route, and the service runs each tool under
// that person's role.

/** A service error as JSON: `not_configured: detail` becomes a code the window can translate plus the detail. */
function failure(e: unknown): NextResponse {
  if (e instanceof AssistantError) {
    const [code, ...rest] = e.message.split(": ");
    return NextResponse.json({ error: code, message: rest.join(": ") }, { status: e.status });
  }
  console.error("[assistant]", e);
  return NextResponse.json({ error: "internal", message: String((e as Error)?.message ?? e) }, { status: 500 });
}

async function respond(work: () => Promise<unknown>): Promise<NextResponse> {
  try {
    return NextResponse.json(await work());
  } catch (e) {
    return failure(e);
  }
}

export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  const action = params.get("action") || "status";
  // Status answers for anyone signed in: it is how a member without `spend` learns there is no
  // button for them, and how the settings page learns where the instance switch stands.
  if (action === "status") {
    const gate = await requireWorkspace("read");
    if (!gate.ok) return gate.response;
    return respond(() => assistantStatus(gate.ws));
  }
  const gate = await requireWorkspace("spend");
  if (!gate.ok) return gate.response;
  const chatId = params.get("chat_id") ?? undefined;
  return respond(() => action === "greeting" ? greeting(gate.ws)
    : action === "chats" ? listChats(gate.ws)
      : getChat(gate.ws, chatId));
}

export async function POST(req: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "bad_request", message: "Expected a JSON body." }, { status: 400 });
  }
  const action = String(body.action ?? "");

  // The instance switch is the owner's alone; everything else is the chat itself.
  if (action === "settings") {
    const gate = await requireWorkspace("manageInstance");
    if (!gate.ok) return gate.response;
    return respond(() => setEnabled(gate.ws, body.enabled));
  }

  const gate = await requireWorkspace("spend");
  if (!gate.ok) return gate.response;
  return respond(() => {
    switch (action) {
      case "send": return sendMessage(gate.ws, body.chat_id, body.message, body.lang, body.page);
      case "step": return stepChat(gate.ws, body.chat_id);
      case "confirm": return confirmChat(gate.ws, body.chat_id, body.approve, body.skip);
      case "delete": return removeChat(gate.ws, body.chat_id).then(() => ({ ok: true }));
      default: throw new AssistantError(`bad_request: unknown action "${action}"`, 400);
    }
  });
}
