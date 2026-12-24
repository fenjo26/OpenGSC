// One-time Google connect links: database and Google side. Rules live in ./policy.
//
// A link does exactly one thing — attach one Google account to the owner's workspace. It never
// creates a user or a session, and nothing here returns workspace data beyond who is asking.

import { google } from "googleapis";
import type { CodeChallengeMethod } from "google-auth-library";
import { prisma, dbAny } from "@/lib/prisma";
import { newToken, sha256Hex } from "@/lib/security/apiTokens";
import { workspaceOwner } from "@/lib/team/owner";
import {
  CONNECT_STATE_TTL_MS, CONNECT_TOKEN_PREFIX, GOOGLE_DATA_SCOPES,
  connectExpiry, decideConnect, decodeFlow, encodeFlow, linkUsable, newConnectState, newPkce, sameState,
  type ConnectStatus,
} from "./policy";

export interface ConnectLinkRow {
  id: string; userId: string; email: string; tokenHash: string;
  stateHash: string | null; stateExpiresAt: Date | null;
  createdAt: Date; expiresAt: Date; usedAt: Date | null; usedEmail: string | null;
}

export interface GoogleGrant {
  providerAccountId: string;
  email: string | null;
  emailVerified: boolean;
  accessToken: string;
  refreshToken: string | null;
  /** Epoch seconds — the unit NextAuth stores in Account.expires_at. */
  expiresAt: number | null;
  scope: string;
  tokenType: string | null;
  idToken: string;
}

const links = () => dbAny.googleConnectLink;

export function googleConfigured(): boolean {
  return !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
}

/**
 * The instance's public origin. NEXTAUTH_URL, never the request's Host: it is what the redirect URI
 * is registered under, and the flow cookie only comes back if the client started on the same host.
 */
export function connectOrigin(): string {
  return new URL(process.env.NEXTAUTH_URL || "http://localhost:3000").origin;
}

const redirectUri = () => `${connectOrigin()}/api/auth/callback/google`;
const client = () => new google.auth.OAuth2(process.env.GOOGLE_CLIENT_ID, process.env.GOOGLE_CLIENT_SECRET, redirectUri());

export async function createConnectLink(userId: string, email: string, days: unknown): Promise<{ link: ConnectLinkRow; url: string }> {
  const token = newToken(CONNECT_TOKEN_PREFIX);
  const link: ConnectLinkRow = await links().create({
    data: { userId, email, tokenHash: sha256Hex(token), expiresAt: connectExpiry(days, Date.now()) },
  });
  return { link, url: `${connectOrigin()}/connect?token=${token}` };
}

/** The live link behind a token, provided the workspace still belongs to whoever created it. */
async function usableLink(token: string) {
  if (!token.startsWith(CONNECT_TOKEN_PREFIX)) return null;
  const link: ConnectLinkRow | null = await links().findUnique({ where: { tokenHash: sha256Hex(token) } });
  if (!link || !linkUsable(link, Date.now())) return null;
  const owner = await workspaceOwner();
  return owner && owner.id === link.userId ? { link, owner } : null;
}

export async function describeConnectLink(token: string) {
  const found = await usableLink(token);
  if (!found) return null;
  const row = await prisma.user.findUnique({ where: { id: found.owner.id }, select: { workspaceName: true } });
  return {
    requester: row?.workspaceName || found.owner.name || found.owner.email || "OpenGSC",
    requesterEmail: found.owner.email,
    email: found.link.email || null,
    expiresAt: found.link.expiresAt,
  };
}

export async function startConnect(token: string): Promise<{ url: string; cookie: string } | null> {
  const found = await usableLink(token);
  if (!found) return null;
  const state = newConnectState();
  const { verifier, challenge } = newPkce();
  const { count } = await links().updateMany({
    where: { id: found.link.id, usedAt: null },
    data: { stateHash: sha256Hex(state), stateExpiresAt: new Date(Date.now() + CONNECT_STATE_TTL_MS) },
  });
  if (!count) return null;
  const url = client().generateAuthUrl({
    access_type: "offline",
    prompt: "consent",
    scope: GOOGLE_DATA_SCOPES,
    state,
    code_challenge: challenge,
    code_challenge_method: "S256" as CodeChallengeMethod,
    ...(found.link.email ? { login_hint: found.link.email } : {}),
  });
  return { url, cookie: encodeFlow({ state, verifier, token }) };
}

async function exchangeWithGoogle(code: string, codeVerifier: string): Promise<GoogleGrant> {
  const oauth = client();
  const { tokens } = await oauth.getToken({ code, codeVerifier });
  if (!tokens.access_token || !tokens.id_token) throw new Error("Google returned no access or ID token");
  const ticket = await oauth.verifyIdToken({ idToken: tokens.id_token, audience: process.env.GOOGLE_CLIENT_ID });
  const identity = ticket.getPayload();
  if (!identity?.sub) throw new Error("Google returned an ID token without a subject");
  return {
    providerAccountId: identity.sub,
    email: identity.email ?? null,
    emailVerified: identity.email_verified === true,
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token ?? null,
    expiresAt: tokens.expiry_date ? Math.floor(tokens.expiry_date / 1000) : null,
    scope: tokens.scope ?? "",
    tokenType: tokens.token_type ?? null,
    idToken: tokens.id_token,
  };
}

class LinkGone extends Error {}

/**
 * Finish the flow. `token` in the result lets the page offer another try; it only ever comes from
 * this browser's own cookie.
 */
export async function completeConnect(
  input: { state: string; code: string | null; error: string | null; cookie: string | null },
  exchange: (code: string, verifier: string) => Promise<GoogleGrant> = exchangeWithGoogle,
): Promise<{ status: ConnectStatus; token: string | null }> {
  const flow = decodeFlow(input.cookie);
  if (!flow || !sameState(flow.state, input.state)) return { status: "state", token: null };
  const result = (status: ConnectStatus) => ({ status, token: status === "connected" || status === "invalid" ? null : flow.token });

  const found = await usableLink(flow.token);
  if (!found) return result("invalid");
  const { link, owner } = found;

  // The state is spent here, before anything is exchanged, so a replayed callback finds nothing.
  const spent = await links().updateMany({
    where: { id: link.id, stateHash: sha256Hex(input.state), stateExpiresAt: { gt: new Date() }, usedAt: null },
    data: { stateHash: null, stateExpiresAt: null },
  });
  if (!spent.count) return result("state");
  if (input.error === "access_denied") return result("denied");
  if (input.error || !input.code) return result("failed");

  let grant: GoogleGrant;
  try {
    grant = await exchange(input.code, flow.verifier);
  } catch (error) {
    // The message only: Google's error object carries the request, client secret included.
    console.warn("[connect-link] Google refused the exchange:", error instanceof Error ? error.message : "unknown error");
    return result("failed");
  }

  const where = { provider_providerAccountId: { provider: "google", providerAccountId: grant.providerAccountId } };
  const existing = await prisma.account.findUnique({ where, select: { refresh_token: true } });
  const refreshToken = grant.refreshToken ?? existing?.refresh_token ?? null;
  const decision = decideConnect({
    linkEmail: link.email, email: grant.email, emailVerified: grant.emailVerified,
    scope: grant.scope, lastingAccess: !!refreshToken,
  });
  if (decision !== "connected") return result(decision);

  const tokens = {
    userId: owner.id,
    access_token: grant.accessToken,
    refresh_token: refreshToken,
    expires_at: grant.expiresAt,
    token_type: grant.tokenType,
    scope: grant.scope,
    id_token: grant.idToken,
  };
  try {
    // Claiming the link and storing the account stand or fall together. The claim repeats every
    // condition, so a link revoked while the client was at Google attaches nothing.
    await prisma.$transaction(async tx => {
      const claimed = await (tx as unknown as typeof dbAny).googleConnectLink.updateMany({
        where: { id: link.id, usedAt: null, expiresAt: { gt: new Date() } },
        data: { usedAt: new Date(), usedEmail: grant.email },
      });
      if (!claimed.count) throw new LinkGone();
      await tx.account.upsert({
        where,
        update: tokens,
        create: { ...tokens, type: "oauth", provider: "google", providerAccountId: grant.providerAccountId },
      });
    });
  } catch (error) {
    if (error instanceof LinkGone) return result("invalid");
    console.error("[connect-link] could not store the connected account:", error);
    return result("failed");
  }
  return result("connected");
}
