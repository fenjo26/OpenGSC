// Chains as groups of hosts (ChainGroup / ChainMember). A chain is one slot of the network; its
// domains replace each other. Members are hosts ("example.com", no www), not Site rows, so a domain
// that only exists in Rybbit can belong to a chain. A host is in at most one chain of a workspace.
//
// An instance that has not run `prisma db push` yet gets `null` from the readers, and the callers
// say "needs db push" — the same contract as src/lib/siteMoves/store.ts.

import { prisma } from "@/lib/prisma";
import { isMissingTable } from "@/lib/gsc/performance";
import { bareHost, buildChain, siteHost, type SiteMoveRow } from "@/lib/siteMoves/chain";
import { groupChains } from "./overview";

export interface ChainGroupRow {
  id: string;
  name: string;
  autoAdd: boolean;
  createdAt: string;
  members: { host: string; addedBy: string; addedAt: string }[];
}

/** "https://www.Example.com/x" / "example.com." / "sc-domain:example.com" → "example.com"; null when it is not a host. */
export function normalizeHost(raw: string): string | null {
  const s = String(raw || "").trim();
  if (!s) return null;
  const viaSite = siteHost(/^[a-z][a-z0-9+.-]*:/i.test(s) ? s : `https://${s}`);
  const h = viaSite ? bareHost(viaSite) : null;
  if (!h || !/^[a-z0-9.-]+$/.test(h) || !h.includes(".") || h.startsWith(".") || h.includes("..")) return null;
  return h;
}

export async function listGroups(userId: string): Promise<ChainGroupRow[] | null> {
  try {
    const [groups, members] = await Promise.all([
      prisma.chainGroup.findMany({ where: { userId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] }),
      prisma.chainMember.findMany({ where: { userId }, orderBy: [{ addedAt: "asc" }, { host: "asc" }] }),
    ]);
    const by = new Map<string, ChainGroupRow>(groups.map(g => [g.id, { id: g.id, name: g.name, autoAdd: g.autoAdd, createdAt: g.createdAt.toISOString(), members: [] }]));
    for (const m of members) by.get(m.groupId)?.members.push({ host: m.host, addedBy: m.addedBy, addedAt: m.addedAt.toISOString() });
    return [...by.values()];
  } catch (e) {
    if (isMissingTable(e)) return null;
    throw e;
  }
}

/** host → chain id. */
export const groupOfHost = (groups: ChainGroupRow[]) => new Map(groups.flatMap(g => g.members.map(m => [m.host, g.id] as const)));

export class GroupError extends Error {
  constructor(public readonly code: "not_found" | "bad_name" | "bad_host" | "host_taken") { super(code); }
}

export async function createGroup(userId: string, name: string, hosts: string[] = []): Promise<string> {
  const n = String(name || "").trim().slice(0, 80);
  if (!n) throw new GroupError("bad_name");
  const g = await prisma.chainGroup.create({ data: { userId, name: n } });
  for (const h of hosts) await addMember(userId, g.id, h).catch(() => {});
  return g.id;
}

export async function updateGroup(userId: string, id: string, patch: { name?: string; autoAdd?: boolean }): Promise<void> {
  const data: { name?: string; autoAdd?: boolean } = {};
  if (patch.name !== undefined) {
    const n = String(patch.name).trim().slice(0, 80);
    if (!n) throw new GroupError("bad_name");
    data.name = n;
  }
  if (patch.autoAdd !== undefined) data.autoAdd = !!patch.autoAdd;
  const r = await prisma.chainGroup.updateMany({ where: { id, userId }, data });
  if (!r.count) throw new GroupError("not_found");
}

export async function deleteGroup(userId: string, id: string): Promise<void> {
  const r = await prisma.chainGroup.deleteMany({ where: { id, userId } });
  if (!r.count) throw new GroupError("not_found");
  await prisma.chainMember.deleteMany({ where: { userId, groupId: id } });
}

/** Adds a host to a chain. A host already in another chain is refused (`host_taken`); in this one — a no-op. */
export async function addMember(userId: string, groupId: string, rawHost: string, addedBy: "manual" | "auto" | "moves" = "manual"): Promise<string> {
  const host = normalizeHost(rawHost);
  if (!host) throw new GroupError("bad_host");
  const g = await prisma.chainGroup.findFirst({ where: { id: groupId, userId }, select: { id: true } });
  if (!g) throw new GroupError("not_found");
  const cur = await prisma.chainMember.findUnique({ where: { userId_host: { userId, host } } });
  if (cur) {
    if (cur.groupId === groupId) return host;
    throw new GroupError("host_taken");
  }
  await prisma.chainMember.create({ data: { userId, groupId, host, addedBy } });
  return host;
}

export async function removeMember(userId: string, groupId: string, rawHost: string): Promise<void> {
  const host = normalizeHost(rawHost) ?? String(rawHost || "");
  await prisma.chainMember.deleteMany({ where: { userId, groupId, host } });
}

/**
 * One chain per linked-move chain (SiteMove, the site page's modal) whose sites are not in a chain
 * yet — the bridge from 1.15.0's moves to chains as groups. Returns how many chains were created.
 */
export async function groupsFromMoves(userId: string, moves: SiteMoveRow[], sites: { id: string; url: string }[]): Promise<number> {
  const urlOf = new Map(sites.map(s => [s.id, s.url]));
  const taken = new Set((await prisma.chainMember.findMany({ where: { userId }, select: { host: true } })).map(m => m.host));
  let created = 0;
  for (const c of groupChains(moves)) {
    const hosts = [...new Set(buildChain(moves, c.id).sites.map(id => normalizeHost(urlOf.get(id) ?? "")).filter((h): h is string => !!h))];
    const fresh = hosts.filter(h => !taken.has(h));
    if (fresh.length < 2 || fresh.length !== hosts.length) continue;
    const g = await prisma.chainGroup.create({ data: { userId, name: `${hosts[0]} → ${hosts[hosts.length - 1]}` } });
    for (const h of hosts) { await prisma.chainMember.create({ data: { userId, groupId: g.id, host: h, addedBy: "moves" } }); taken.add(h); }
    created++;
  }
  return created;
}
