import NextAuth from "next-auth";
import type { NextRequest } from "next/server";
import { authOptions } from "@/lib/auth";
import { connectCallback } from "@/lib/googleConnect/http";
import { isConnectState } from "@/lib/googleConnect/policy";

const handler = NextAuth(authOptions);

// A client finishing a one-time connect link (issue #46) lands on the same redirect URI as the
// owner's own Google flow, so no instance has to register a second one. Their `state` says which
// flow it is; NextAuth never sees those requests, so they cannot produce a session.
export async function GET(req: NextRequest, context: { params: Promise<{ nextauth: string[] }> }) {
  const state = req.nextUrl.searchParams.get("state");
  if (req.nextUrl.pathname.endsWith("/callback/google") && isConnectState(state)) return connectCallback(req, state);
  return handler(req, context);
}

export { handler as POST };
