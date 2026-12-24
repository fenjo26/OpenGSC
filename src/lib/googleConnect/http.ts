import { NextResponse, type NextRequest } from "next/server";
import { SlidingWindowRateLimiter } from "@/lib/ext/rateLimit";
import { clientIpFromHeaders } from "@/lib/security/clientIp";
import { CONNECT_COOKIE, CONNECT_STATE_TTL_MS } from "./policy";
import { completeConnect, connectOrigin } from "./service";

/** The cookie is only ever needed by the callback, so it is sent nowhere else. */
const COOKIE_PATH = "/api/auth/callback/google";
export const NO_STORE = { "Cache-Control": "no-store" };

const limiter = new SlidingWindowRateLimiter(30, 60_000);

export function connectRateLimited(req: Request): boolean {
  const now = Date.now();
  limiter.prune(now);
  return !limiter.hit(clientIpFromHeaders(req.headers), now).allowed;
}

export function setFlowCookie(res: NextResponse, value: string): void {
  res.cookies.set(CONNECT_COOKIE, value, {
    httpOnly: true, sameSite: "lax", secure: connectOrigin().startsWith("https://"),
    path: COOKIE_PATH, maxAge: value ? CONNECT_STATE_TTL_MS / 1000 : 0,
  });
}

/** Google's redirect for a connect link. Reached from the NextAuth route, by `state` prefix. */
export async function connectCallback(req: NextRequest, state: string): Promise<NextResponse> {
  const target = new URL("/connect", connectOrigin());
  if (connectRateLimited(req)) {
    target.searchParams.set("status", "failed");
  } else {
    const params = req.nextUrl.searchParams;
    const { status, token } = await completeConnect({
      state,
      code: params.get("code"),
      error: params.get("error"),
      cookie: req.cookies.get(CONNECT_COOKIE)?.value ?? null,
    }).catch(error => {
      console.error("[connect-link] callback failed:", error instanceof Error ? error.message : "unknown error");
      return { status: "failed" as const, token: null };
    });
    target.searchParams.set("status", status);
    if (token) target.searchParams.set("token", token);
  }
  const res = NextResponse.redirect(target, { headers: NO_STORE });
  setFlowCookie(res, "");
  return res;
}
