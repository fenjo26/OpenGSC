import { NextResponse } from "next/server";
import { workspaceUserId } from "@/lib/team/workspace";
import { prisma } from "@/lib/prisma";
import { listGroups, createGroup, updateGroup, deleteGroup, addMember, removeMember, groupsFromMoves, GroupError } from "@/lib/chains/groups";
import { listUserMoves } from "@/lib/siteMoves/store";
import { readRybbitConfig } from "@/lib/rybbit/config";
import { createRybbitClient } from "@/lib/rybbit/client";
import { discoverHosts } from "@/lib/chains/rybbitHosts";

// Chains as groups of hosts (src/lib/chains/groups.ts).
//   GET   → { groups, rybbitHosts (hosts Rybbit tracks, for the picker; null without Rybbit), movesChains }
//   POST  { action: "create", name, hosts? } | { action: "update", id, name?, autoAdd? } | { action: "delete", id }
//         { action: "add", id, host } | { action: "remove", id, host } | { action: "fromMoves" }

export async function GET() {
  const userId = await workspaceUserId();
  if (!userId) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const groups = await listGroups(userId);
  if (groups === null) return NextResponse.json({ needsDbPush: true });
  let rybbitHosts: string[] | null = null;
  const cfg = await readRybbitConfig();
  if (cfg) {
    try { rybbitHosts = (await discoverHosts(cfg, createRybbitClient(cfg))).hosts.map(h => h.host); }
    catch { rybbitHosts = []; }
  }
  const moves = await listUserMoves(userId).catch(() => null);
  return NextResponse.json({ groups, rybbitHosts, movesCount: moves?.length ?? 0 });
}

export async function POST(req: Request) {
  const userId = await workspaceUserId("write");
  if (!userId) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const b = await req.json().catch(() => ({} as Record<string, unknown>));
  const id = String(b.id ?? "");
  try {
    switch (b.action) {
      case "create": {
        const hosts = Array.isArray(b.hosts) ? b.hosts.map(String) : [];
        return NextResponse.json({ ok: true, id: await createGroup(userId, String(b.name ?? ""), hosts) });
      }
      case "update":
        await updateGroup(userId, id, { name: b.name === undefined ? undefined : String(b.name), autoAdd: b.autoAdd === undefined ? undefined : !!b.autoAdd });
        return NextResponse.json({ ok: true });
      case "delete":
        await deleteGroup(userId, id);
        return NextResponse.json({ ok: true });
      case "add":
        return NextResponse.json({ ok: true, host: await addMember(userId, id, String(b.host ?? "")) });
      case "remove":
        await removeMember(userId, id, String(b.host ?? ""));
        return NextResponse.json({ ok: true });
      case "fromMoves": {
        const moves = await listUserMoves(userId);
        if (!moves) return NextResponse.json({ ok: true, created: 0 });
        const sites = await prisma.site.findMany({ where: { userId }, select: { id: true, url: true } });
        return NextResponse.json({ ok: true, created: await groupsFromMoves(userId, moves, sites) });
      }
      default:
        return NextResponse.json({ error: "bad_action" }, { status: 400 });
    }
  } catch (e) {
    if (e instanceof GroupError) return NextResponse.json({ error: e.code }, { status: e.code === "not_found" ? 404 : e.code === "host_taken" ? 409 : 400 });
    const msg = String((e as { message?: string })?.message ?? e);
    if (/no such table|doesn't exist|does not exist|P2021/i.test(msg)) return NextResponse.json({ error: "needs_db_push" }, { status: 503 });
    console.error("[chains:groups]", e);
    return NextResponse.json({ error: "save_failed" }, { status: 500 });
  }
}
