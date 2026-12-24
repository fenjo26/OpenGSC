// One-time links that let a client attach their own Google account (issue #46): the pure rules.
//
// No Prisma, no network, so the security boundary is unit-testable. `service.ts` gathers the facts
// and acts on the decision.
//
// The flow returns to NextAuth's own redirect URI (/api/auth/callback/google), because that is the
// one every instance has already registered in Google Cloud. The two are told apart by the prefix
// of `state`: NextAuth's is an encrypted JWT ("eyJ…"), ours starts with CONNECT_STATE_PREFIX.

import { createHash, randomBytes, timingSafeEqual } from "crypto";

export const GSC_SCOPE = "https://www.googleapis.com/auth/webmasters.readonly";
export const GA4_SCOPE = "https://www.googleapis.com/auth/analytics.readonly";
/** What every connected Google account is asked for, by the owner's own flow and by a link alike. */
export const GOOGLE_DATA_SCOPES = `openid email profile ${GSC_SCOPE} ${GA4_SCOPE}`;

export const CONNECT_TOKEN_PREFIX = "ogcl_";
export const CONNECT_STATE_PREFIX = "ogcs_";
export const CONNECT_COOKIE = "opengsc_connect_flow";
/** How long a client may spend on Google's consent screen. */
export const CONNECT_STATE_TTL_MS = 15 * 60_000;
export const CONNECT_EXPIRY_DAYS: readonly number[] = [1, 7, 30];
export const CONNECT_DEFAULT_DAYS = 7;

const DAY_MS = 86_400_000;

export type ConnectStatus =
  | "connected"
  | "invalid"        // unknown, used, expired or revoked link — deliberately not told apart
  | "state"          // the callback does not belong to a flow this browser started
  | "denied"         // the client pressed Cancel at Google
  | "wrong_account"  // the link names an address, and this is not it
  | "no_access"      // neither Search Console nor Analytics was ticked on the consent screen
  | "failed";        // Google refused the exchange, or returned no lasting access

export function normalizeConnectEmail(raw: unknown): string {
  return typeof raw === "string" ? raw.trim().toLowerCase().slice(0, 320) : "";
}

export function isPlausibleEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

export function connectExpiry(days: unknown, now: number): Date {
  const n = CONNECT_EXPIRY_DAYS.includes(Number(days)) ? Number(days) : CONNECT_DEFAULT_DAYS;
  return new Date(now + n * DAY_MS);
}

export function linkUsable(link: { usedAt: Date | null; expiresAt: Date } | null | undefined, now: number): boolean {
  return !!link && !link.usedAt && new Date(link.expiresAt).getTime() > now;
}

export function newConnectState(): string {
  return CONNECT_STATE_PREFIX + randomBytes(32).toString("base64url");
}

export function isConnectState(state: string | null | undefined): state is string {
  return typeof state === "string" && state.startsWith(CONNECT_STATE_PREFIX);
}

export function newPkce(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString("base64url");
  return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
}

export interface ConnectFlow { state: string; verifier: string; token: string }

/** The httpOnly cookie that ties the callback to the browser which pressed "Continue". */
export function encodeFlow(flow: ConnectFlow): string {
  return [flow.state, flow.verifier, flow.token].join(".");
}

export function decodeFlow(raw: string | null | undefined): ConnectFlow | null {
  const parts = String(raw ?? "").split(".");
  if (parts.length !== 3 || parts.some(p => !/^[\w-]{20,200}$/.test(p))) return null;
  return { state: parts[0]!, verifier: parts[1]!, token: parts[2]! };
}

export function sameState(a: string, b: string): boolean {
  const x = createHash("sha256").update(a).digest();
  const y = createHash("sha256").update(b).digest();
  return timingSafeEqual(x, y);
}

export interface ConnectFacts {
  /** The address the owner restricted the link to; empty means any account. */
  linkEmail: string;
  email: string | null;
  emailVerified: boolean;
  scope: string;
  /** A refresh token came with this grant, or an earlier one is already stored. */
  lastingAccess: boolean;
}

/** Whether a completed Google grant may be attached. "connected" is the only yes. */
export function decideConnect(f: ConnectFacts): Extract<ConnectStatus, "connected" | "wrong_account" | "no_access" | "failed"> {
  const wanted = normalizeConnectEmail(f.linkEmail);
  if (wanted && (!f.emailVerified || normalizeConnectEmail(f.email) !== wanted)) return "wrong_account";
  const granted = new Set(f.scope.split(/\s+/));
  // Google lets people untick individual permissions. One of the two is a useful account; none
  // would sit in Settings looking connected and never return a row.
  if (!granted.has(GSC_SCOPE) && !granted.has(GA4_SCOPE)) return "no_access";
  if (!f.lastingAccess) return "failed";
  return "connected";
}
