// Which hosts Rybbit tracks, and their hourly series.
//
// Networks that rotate domains daily rarely create a Rybbit site per domain: one tracking script
// goes on every domain and Rybbit records the `hostname`. So the hosts are discovered per site:
//   no hostname seen, or one  → the site is one host, its series needs no filter;
//   several                   → one host per hostname (www folded in), each series filtered by it.

import { mapLimit } from "@/lib/decay/httpCheck";
import { bareHost } from "@/lib/siteMoves/chain";
import { rybbitCached } from "@/lib/rybbit/cache";
import { buildFilters, hourRange, type RybbitClient, type RybbitPoint, type RybbitSite, type RybbitSource } from "@/lib/rybbit/client";
import type { RybbitConfig } from "@/lib/rybbit/config";
import { RybbitError, type RybbitErrorCode } from "@/lib/rybbit/transport";
import { parseBucket } from "@/lib/rybbit/hours";

export interface WatchedHost {
  host: string;
  siteId: string;
  /** Raw hostnames to filter the site's series by; null — the whole site is this host. */
  hostnames: string[] | null;
}

/** Hosts from each site's observed hostnames. Pure. A host seen in two sites keeps the first site (by siteId). */
export function hostsFromSites(perSite: { site: RybbitSite; hostnames: { value: string; count: number }[] | null }[]): WatchedHost[] {
  const out = new Map<string, WatchedHost>();
  const sorted = [...perSite].sort((a, b) => a.site.siteId.localeCompare(b.site.siteId, undefined, { numeric: true }));
  for (const { site, hostnames } of sorted) {
    const byHost = new Map<string, string[]>();
    for (const r of hostnames ?? []) {
      const raw = r.value.trim().toLowerCase();
      if (!raw) continue;
      const h = bareHost(raw);
      byHost.set(h, [...(byHost.get(h) ?? []), raw]);
    }
    if (byHost.size <= 1) {
      const host = byHost.size ? [...byHost.keys()][0] : bareHost(site.domain);
      if (host && !out.has(host)) out.set(host, { host, siteId: site.siteId, hostnames: null });
      continue;
    }
    for (const [host, raws] of byHost) {
      if (!out.has(host)) out.set(host, { host, siteId: site.siteId, hostnames: [...new Set(raws)].sort() });
    }
  }
  return [...out.values()].sort((a, b) => a.host.localeCompare(b.host));
}

const DISCOVERY_DAYS = 10;

/** Every tracked host. Hostnames are read over the last 10 days; a site whose hostname read failed
 *  counts as one host (its domain) rather than disappearing. Cached 10 minutes. */
export async function discoverHosts(cfg: RybbitConfig, client: RybbitClient, now = new Date()): Promise<{ hosts: WatchedHost[]; sites: RybbitSite[] }> {
  return rybbitCached(cfg, "hosts", async () => {
    const sites = await client.listSites();
    const toHour = Math.floor(now.getTime() / 3_600_000) - 1;
    const range = hourRange(toHour - DISCOVERY_DAYS * 24 + 1, toHour);
    const perSite = await mapLimit(sites, 6, async site => {
      try { return { site, hostnames: await client.hostnames(site.siteId, range) }; }
      catch (e) {
        if (e instanceof RybbitError && e.code === "unauthorized") throw e;
        return { site, hostnames: null };
      }
    });
    return { hosts: hostsFromSites(perSite), sites };
  }, 10 * 60_000);
}

export interface HostSeries { series: Map<string, Map<number, RybbitPoint>>; failed: { host: string; code: RybbitErrorCode }[] }

/** Hourly series [fromHour, toHour] for each host, 6 at a time; a host whose read failed is listed in `failed`. */
export async function hourlyByHost(cfg: RybbitConfig, client: RybbitClient, hosts: WatchedHost[], fromHour: number, toHour: number, source: RybbitSource): Promise<HostSeries> {
  const series = new Map<string, Map<number, RybbitPoint>>();
  const failed: HostSeries["failed"] = [];
  await mapLimit(hosts, 6, async h => {
    const key = `ts|${h.siteId}|${(h.hostnames ?? []).join(",")}|${source}|${fromHour}|${toHour}`;
    try {
      const points = await rybbitCached(cfg, key, () => client.hourly(h.siteId, hourRange(fromHour, toHour), buildFilters(source, h.hostnames)));
      const m = new Map<number, RybbitPoint>();
      for (const p of points) {
        const hr = parseBucket(p.time);
        if (hr != null && hr >= fromHour && hr <= toHour) m.set(hr, p);
      }
      series.set(h.host, m);
    } catch (e) {
      failed.push({ host: h.host, code: e instanceof RybbitError ? e.code : "unreachable" });
    }
  });
  failed.sort((a, b) => a.host.localeCompare(b.host));
  return { series, failed };
}
