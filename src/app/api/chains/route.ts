import { NextResponse } from "next/server";
import { workspaceUserId } from "@/lib/team/workspace";
import { chainsResponse } from "@/lib/chains/store";

// Portfolio view of domain chains (src/lib/chains). Read-only: moves are linked through
// /api/site-moves.
//
//   GET ?period=7d|28d|90d&scope=<head site id>|unchained&metric=clicks|impressions&limit=12|30|all
//
// Without `scope` the answer is the overview only. The list_chains / get_chain MCP tools return
// the same object through the same function.

export async function GET(req: Request) {
  const userId = await workspaceUserId();
  if (!userId) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const p = new URL(req.url).searchParams;
  try {
    const out = await chainsResponse(userId, {
      period: p.get("period"),
      scope: p.get("scope") || null,
      metric: p.get("metric"),
      limit: p.get("limit"),
    });
    return NextResponse.json(out);
  } catch (e) {
    console.error("[chains:get]", e);
    return NextResponse.json({ error: "read_failed" }, { status: 500 });
  }
}
