import { NextResponse } from "next/server";
import { connectRateLimited, NO_STORE } from "@/lib/googleConnect/http";
import { describeConnectLink } from "@/lib/googleConnect/service";

// POST /api/connect-google { token } — who is asking, for the page a client opens. No session: the
// token is the check. POST, so that a link-preview bot opening the page never reaches it.
export async function POST(req: Request) {
  if (connectRateLimited(req)) return NextResponse.json({ error: "rate_limited" }, { status: 429, headers: NO_STORE });
  const body = await req.json().catch(() => null) as { token?: unknown } | null;
  try {
    const info = await describeConnectLink(String(body?.token ?? ""));
    if (!info) return NextResponse.json({ error: "invalid" }, { status: 404, headers: NO_STORE });
    return NextResponse.json(info, { headers: NO_STORE });
  } catch {
    return NextResponse.json({ error: "failed" }, { status: 500, headers: NO_STORE });
  }
}
