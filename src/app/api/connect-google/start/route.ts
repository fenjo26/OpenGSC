import { NextResponse } from "next/server";
import { connectRateLimited, NO_STORE, setFlowCookie } from "@/lib/googleConnect/http";
import { googleConfigured, startConnect } from "@/lib/googleConnect/service";

// POST /api/connect-google/start { token } → { url } — begins the Google consent for one link and
// binds it to this browser. Does not consume the link: only a successful callback does.
export async function POST(req: Request) {
  if (connectRateLimited(req)) return NextResponse.json({ error: "rate_limited" }, { status: 429, headers: NO_STORE });
  const body = await req.json().catch(() => null) as { token?: unknown } | null;
  try {
    if (!googleConfigured()) return NextResponse.json({ error: "failed" }, { status: 503, headers: NO_STORE });
    const started = await startConnect(String(body?.token ?? ""));
    if (!started) return NextResponse.json({ error: "invalid" }, { status: 404, headers: NO_STORE });
    const res = NextResponse.json({ url: started.url }, { headers: NO_STORE });
    setFlowCookie(res, started.cookie);
    return res;
  } catch {
    return NextResponse.json({ error: "failed" }, { status: 500, headers: NO_STORE });
  }
}
