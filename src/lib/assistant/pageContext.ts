import "server-only";
// Which page the user has open when they write to the assistant.
//
// The browser sends a kind, and for a site's page the host from the address bar — never a name.
// The name is looked up here, among the sites of the workspace the request belongs to, so the
// model can be told «the site "example.com"» without trusting a word the client could have made
// up, and without naming a site the person is not allowed to see.
import { prisma } from "@/lib/prisma";
import type { ResolvedPage } from "./agent";
import { PAGE_KINDS, SITE_TABS } from "./assistantMap";

/** The page reference after validation: a kind the app knows, a tab the site page has, or null. */
export function normalizePage(raw: unknown): { kind: string; id?: string; tab?: string } | null {
  if (!raw || typeof raw !== "object") return null;
  const { kind, id, tab } = raw as { kind?: unknown; id?: unknown; tab?: unknown };
  if (typeof kind !== "string" || !(PAGE_KINDS as readonly string[]).includes(kind)) return null;
  const out: { kind: string; id?: string; tab?: string } = { kind };
  if (kind === "site") {
    let host = typeof id === "string" ? id.trim() : "";
    try { host = decodeURIComponent(host); } catch { /* already decoded */ }
    // The address bar carries at most a host; anything longer is not a site this app opens.
    if (host && host.length <= 253 && !/[\s/\\]/.test(host)) out.id = host;
  }
  if (typeof tab === "string" && (SITE_TABS as readonly string[]).includes(tab)) out.tab = tab;
  return out;
}

/**
 * The open page as the model is told about it. A site the workspace does not have yields a
 * reference without a name — the prompt then tells the model to ask — rather than null, because
 * the page's tool set still depends on the tab.
 */
export async function resolvePage(userId: string, raw: unknown): Promise<ResolvedPage | null> {
  const page = normalizePage(raw);
  if (!page) return null;
  const resolved: ResolvedPage = { kind: page.kind, ...(page.tab ? { tab: page.tab } : {}) };
  if (page.kind === "site" && page.id) {
    try {
      const site = await prisma.site.findFirst({
        where: { userId, OR: [{ url: page.id }, { id: page.id }] },
        select: { url: true },
      });
      if (site?.url) resolved.name = site.url;
    } catch {
      // No readable site table: the reference stays nameless.
    }
  }
  return resolved;
}
