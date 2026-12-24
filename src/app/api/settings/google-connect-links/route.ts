import { NextResponse } from "next/server";
import { workspaceUserId } from "@/lib/team/workspace";
import { dbAny } from "@/lib/prisma";
import { NO_STORE } from "@/lib/googleConnect/http";
import { isPlausibleEmail, normalizeConnectEmail } from "@/lib/googleConnect/policy";
import { createConnectLink, googleConfigured, type ConnectLinkRow } from "@/lib/googleConnect/service";

// One-time links a client uses to attach their own Google account (Settings → My Google Accounts).
//
// GET    → { links }                      — never a token
// POST   { email?, days? } → { link, url } — the one time the URL is shown
// DELETE ?id=                             — revoke an open link, or clear a finished one
//
// Owner-only (manageSecrets), like the accounts themselves.

const MANAGE = "manageSecrets" as const;
const MAX_OPEN_LINKS = 50;

const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: NO_STORE });

const dto = (r: ConnectLinkRow) => ({
  id: r.id, email: r.email, createdAt: r.createdAt, expiresAt: r.expiresAt, usedAt: r.usedAt, usedEmail: r.usedEmail,
});

export async function GET() {
  const userId = await workspaceUserId(MANAGE);
  if (!userId) return reply({ error: "Unauthorized" }, 401);
  try {
    const rows: ConnectLinkRow[] = await dbAny.googleConnectLink.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, take: 100 });
    return reply({ links: rows.map(dto) });
  } catch {
    return reply({ links: [], notMigrated: true });
  }
}

export async function POST(req: Request) {
  const userId = await workspaceUserId(MANAGE);
  if (!userId) return reply({ error: "Unauthorized" }, 401);
  if (!googleConfigured()) return reply({ error: "google_not_configured" }, 409);
  const body = await req.json().catch(() => null) as { email?: unknown; days?: unknown } | null;
  const email = normalizeConnectEmail(body?.email);
  if (email && !isPlausibleEmail(email)) return reply({ error: "invalid_email" }, 400);
  try {
    const open: number = await dbAny.googleConnectLink.count({ where: { userId, usedAt: null, expiresAt: { gt: new Date() } } });
    if (open >= MAX_OPEN_LINKS) return reply({ error: "too_many_links" }, 409);
    const { link, url } = await createConnectLink(userId, email, body?.days);
    return reply({ link: dto(link), url });
  } catch {
    return reply({ error: "not_migrated" }, 500);
  }
}

export async function DELETE(req: Request) {
  const userId = await workspaceUserId(MANAGE);
  if (!userId) return reply({ error: "Unauthorized" }, 401);
  const id = new URL(req.url).searchParams.get("id") ?? "";
  try {
    const { count } = await dbAny.googleConnectLink.deleteMany({ where: { id, userId } });
    return count ? reply({ ok: true }) : reply({ error: "not_found" }, 404);
  } catch {
    return reply({ error: "not_migrated" }, 500);
  }
}
