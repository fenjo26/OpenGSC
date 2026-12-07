// MCP tools for domain chains (src/lib/chains): the same reads as GET /api/chains and the /chains
// page, through the same functions — an agent and the page always see the same numbers.

import { type McpTool, resolveSite } from "./shared";
import { chainsResponse, CHAINS_PERIODS } from "@/lib/chains/store";
import { groupChains } from "@/lib/chains/overview";
import { listUserMoves } from "@/lib/siteMoves/store";

const PERIOD_PROP = {
  type: "string", enum: [...CHAINS_PERIODS],
  description: "window: 7d | 28d (default) | 90d — whole days ending two days back, where Search Console is final; the previous window is the equally long one before it",
};

export const CHAINS_TOOLS: McpTool[] = [
  {
    name: "list_chains",
    cost: "local",
    readOnly: true,
    description:
      "Domain chains of the workspace — sites linked by recorded moves (a new domain after a block, a subdomain that is its own property). Returns every chain (its sites head → last, the moves with dates and reasons, moves in the period, web-search clicks/impressions/CTR/position over the window and the previous one), the live sites that are in no chain, how many hidden or archived sites are in no chain, totals across all chains, and `suggestions`: moves the detector recognised from the shape of daily clicks but nobody linked yet — a guess, not a fact. `curr`/`prev` are null when Search Console has no rows for that window (not zero). `needsDbPush: true` means the instance has not created the SiteMove table yet.",
    inputSchema: {
      type: "object",
      properties: { period: PERIOD_PROP },
    },
    handler: async (userId, args) => chainsResponse(userId, { period: args.period }),
  },
  {
    name: "get_chain",
    cost: "local",
    readOnly: true,
    description:
      "One domain chain in detail, plus the list_chains overview. `chain` is a domain, GSC property or site id of ANY site in the chain, or \"unchained\" for the live sites that are in no chain. The `scope` block has every site of the chain with its metrics and deltaPct vs the previous window (null when the previous window was 0 or had no data), a per-day stacked series (one column per site; with `limit`, the remaining sites are summed into \"__rest\" and `restCount` says how many), move markers inside the window, and for a chain every move with its recovery: the old domain's daily baseline over the 28 days before the move, days until the new domain's 7-day median reached 50% / 80% of it (null = not yet), and where it is now.",
    inputSchema: {
      type: "object",
      properties: {
        chain: { type: "string", description: "domain, GSC property or site id of any site in the chain, or \"unchained\"" },
        period: PERIOD_PROP,
        metric: { type: "string", enum: ["clicks", "impressions"], description: "what the series and deltaPct are about (default clicks)" },
        limit: { type: ["integer", "string"], description: "sites with their own series column: a number ≥ 1 (default 12) or \"all\"" },
      },
      required: ["chain"],
    },
    handler: async (userId, args) => {
      const raw = String(args.chain ?? "").trim();
      if (!raw) throw new Error("Missing required argument: chain (a domain, GSC property or site id of any site in the chain, or \"unchained\")");
      let scope = "unchained";
      if (raw !== "unchained") {
        const site = await resolveSite(userId, raw);
        const moves = await listUserMoves(userId);
        if (moves === null) return { needsDbPush: true };
        const group = groupChains(moves).find(g => g.siteIds.includes(site.id));
        if (!group) throw new Error(`Chain not found: "${raw}". Call list_chains to see the available chains.`);
        scope = group.id;
      }
      return chainsResponse(userId, { period: args.period, scope, metric: args.metric, limit: args.limit });
    },
  },
];
