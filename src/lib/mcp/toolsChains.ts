// MCP tools for chains (src/lib/chains): a chain is a group of domains of one slot of the network
// that replace each other. Same functions as the /chains page and its routes, so an agent and the
// page always see the same numbers.

import { type McpTool, resolveSite } from "./shared";
import { chainsResponse, CHAINS_PERIODS } from "@/lib/chains/store";
import { listGroups, normalizeHost } from "@/lib/chains/groups";
import { liveChains, chainEvents, LIVE_PERIODS } from "@/lib/chains/live";
import { RYBBIT_SOURCES } from "@/lib/rybbit/client";
import { siteHost, bareHost } from "@/lib/siteMoves/chain";

const PERIOD_PROP = {
  type: "string", enum: [...CHAINS_PERIODS],
  description: "Search Console window: 7d (default) | 28d — whole days ending two days back, where Search Console is final; the previous window is the equally long one before it",
};

/** A chain by id, name, member host, or a site on a member host. null when none matches. */
async function resolveChain(userId: string, raw: string): Promise<string | null | "needsDbPush"> {
  const groups = await listGroups(userId);
  if (groups === null) return "needsDbPush";
  const byId = groups.find(g => g.id === raw) ?? groups.find(g => g.name.toLowerCase() === raw.toLowerCase());
  if (byId) return byId.id;
  const host = normalizeHost(raw);
  const byHost = host ? groups.find(g => g.members.some(m => m.host === host)) : undefined;
  if (byHost) return byHost.id;
  try {
    const site = await resolveSite(userId, raw);
    const h = siteHost(site.url);
    const g = h ? groups.find(gr => gr.members.some(m => m.host === bareHost(h))) : undefined;
    return g?.id ?? null;
  } catch {
    return null;
  }
}

export const CHAINS_TOOLS: McpTool[] = [
  {
    name: "list_chains",
    cost: "local",
    readOnly: true,
    description:
      "Chains of the workspace from Search Console data. A chain is a group of domains of one slot of a site network that replace each other (a new domain after a block). Returns every chain (name, member hosts, which of them have no Search Console site, moves linked by hand, switches the hourly detector recorded in the window, web-search clicks/impressions/CTR/position over the window and the previous one), the live sites in no chain, how many hidden or archived sites are in no chain, totals across chains, and `suggestions` — sites whose daily clicks look like one took over from the other, a guess. `curr`/`prev` are null when Search Console has no rows for that window (not zero). For hourly traffic use get_chain_traffic. `needsDbPush: true` means the instance has not created the chain tables yet.",
    inputSchema: { type: "object", properties: { period: PERIOD_PROP } },
    handler: async (userId, args) => chainsResponse(userId, { period: args.period }),
  },
  {
    name: "get_chain",
    cost: "local",
    readOnly: true,
    description:
      "One chain in detail from Search Console data, plus the list_chains overview. `chain` is the chain's id or name, a member domain, a GSC property or site id of a site on a member domain, or \"unchained\" for the live sites in no chain. The `scope` block has every site with its metrics and deltaPct vs the previous window (null when the previous window was 0 or had no data), a per-day stacked series (one column per site; with `limit`, the rest are summed into \"__rest\" and `restCount` says how many), and the moves linked by hand with their recovery (old domain's baseline, days until the new one reached 50% / 80% of it, where it is now).",
    inputSchema: {
      type: "object",
      properties: {
        chain: { type: "string", description: "chain id or name, a member domain, or \"unchained\"" },
        period: PERIOD_PROP,
        metric: { type: "string", enum: ["clicks", "impressions"], description: "what the series and deltaPct are about (default clicks)" },
        limit: { type: ["integer", "string"], description: "sites with their own series column: a number ≥ 1 (default 12) or \"all\"" },
      },
      required: ["chain"],
    },
    handler: async (userId, args) => {
      const raw = String(args.chain ?? "").trim();
      if (!raw) throw new Error("Missing required argument: chain (chain id or name, a member domain, or \"unchained\")");
      let scope = "unchained";
      if (raw !== "unchained") {
        const id = await resolveChain(userId, raw);
        if (id === "needsDbPush") return { needsDbPush: true };
        if (!id) throw new Error(`Chain not found: "${raw}". Call list_chains to see the available chains.`);
        scope = id;
      }
      return chainsResponse(userId, { period: args.period, scope, metric: args.metric, limit: args.limit });
    },
  },
  {
    name: "get_chain_traffic",
    // Leaves the server (to the operator's own Rybbit), so not "local" even though nothing is paid.
    cost: "net",
    readOnly: true,
    description:
      "Hourly traffic of the chains from the workspace's own Rybbit instance (self-hosted web analytics, connected under Settings → Integrations): every chain and every host Rybbit tracks over the last 24 h, 48 h or 7 days, stacked by chain (`chart: chains`, all chains) or by host. Hosts are Rybbit sites, or the hostnames inside one Rybbit site when one tracker serves many domains. Hours are UTC, only finished hours. `users` is summed per hour (unique per hour, not per period). Also returns the switch detector's counts (switches in 24 h / 30 days, domains left without traffic in 24 h) and the latest events. `source` narrows to traffic from search and AI assistants. Calls the operator's own Rybbit API over HTTP (no credits; answers are cached for 5 minutes); `configured: false` when Rybbit is not connected.",
    inputSchema: {
      type: "object",
      properties: {
        period: { type: "string", enum: [...LIVE_PERIODS], description: "24h (default) | 48h | 7d" },
        source: { type: "string", enum: [...RYBBIT_SOURCES], description: "all (default) | search_ai (organic search + AI) | search | ai" },
        metric: { type: "string", enum: ["users", "sessions", "pageviews"], description: "default users" },
        chain: { type: "string", description: "chain id or name, a member domain, or \"unchained\"; omit for all chains" },
        chart: { type: "string", enum: ["chains", "sites"], description: "stack by chain (default for all chains) or by host" },
        limit: { type: ["integer", "string"], description: "hosts with their own column when stacking by host: a number (default 12) or \"all\"" },
      },
    },
    handler: async (userId, args) => {
      let scope = "all";
      const raw = String(args.chain ?? "").trim();
      if (raw === "unchained") scope = "unchained";
      else if (raw) {
        const id = await resolveChain(userId, raw);
        if (id === "needsDbPush") return { needsDbPush: true };
        if (!id) throw new Error(`Chain not found: "${raw}". Call list_chains to see the available chains.`);
        scope = id;
      }
      return liveChains(userId, { period: args.period, source: args.source, metric: args.metric, chart: args.chart, limit: args.limit, scope });
    },
  },
  {
    name: "list_chain_switches",
    cost: "local",
    readOnly: true,
    description:
      "Switches and drops the hourly detector recorded from Rybbit data over the last 30 days, newest first (at most 30): `switch` — a domain lost its share of the traffic and another picked it up within a day (`toHost`, and whether it was added to the chain automatically); `drop` — nobody picked it up, the domain is probably blocked. `hour` is the UTC hour the loss was confirmed (three hours in a row). With counts for 24 h and 30 days. Optional `chain` narrows to one chain or \"unchained\".",
    inputSchema: {
      type: "object",
      properties: { chain: { type: "string", description: "chain id or name, a member domain, or \"unchained\"" } },
    },
    handler: async (userId, args) => {
      let scope = "all";
      const raw = String(args.chain ?? "").trim();
      if (raw === "unchained") scope = "unchained";
      else if (raw) {
        const id = await resolveChain(userId, raw);
        if (id === "needsDbPush") return { needsDbPush: true };
        if (!id) throw new Error(`Chain not found: "${raw}". Call list_chains to see the available chains.`);
        scope = id;
      }
      try { return await chainEvents(userId, scope); }
      catch (e) { if (/no such table|does not exist|P2021/i.test(String((e as Error)?.message))) return { needsDbPush: true }; throw e; }
    },
  },
];
