import { NextResponse } from "next/server";
import { workspaceUserId } from "@/lib/team/workspace";
import { liveChains } from "@/lib/chains/live";

// Hourly chains from Rybbit (src/lib/chains/live.ts).
//   GET ?period=24h|48h|7d&source=all|search_ai|search|ai&metric=users|sessions|pageviews
//       &chart=chains|sites&scope=all|unchained|<chain id>&limit=12|30|all
// Rybbit trouble is never a 500: the answer says `status` and `error`.

export async function GET(req: Request) {
  const userId = await workspaceUserId();
  if (!userId) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const p = new URL(req.url).searchParams;
  try {
    return NextResponse.json(await liveChains(userId, Object.fromEntries(p)));
  } catch (e) {
    console.error("[chains:live]", e);
    return NextResponse.json({ error: "read_failed" }, { status: 500 });
  }
}
