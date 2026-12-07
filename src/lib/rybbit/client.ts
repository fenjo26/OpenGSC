// Rybbit HTTP API, read-only. The API is in beta, so every answer is checked by shape: a missing
// field is `bad_response`, never an empty list. Documented at rybbit-io/rybbit docs/content/docs/api.
//
//   GET /api/organizations                              → [{ id, sites: [{ id, domain, name }] }]
//   GET /api/organizations/:org/sites                   → { sites: [{ siteId, domain, name }] } (fallback)
//   GET /api/sites/:site/metric?parameter=hostname      → { data: { data: [{ value, count }], totalCount } }
//   GET /api/sites/:site/overview/time-series           → { data: [{ time, users, sessions, pageviews }] }

import { RybbitError, safeRybbitGet, type RybbitGet } from "./transport";
import type { RybbitConfig } from "./config";
import { hourLabel } from "./hours";

export interface RybbitSite { siteId: string; name: string; domain: string; organizationId: string }
export interface RybbitPoint { time: string; users: number; sessions: number; pageviews: number }
export type RybbitMetric = "users" | "sessions" | "pageviews";

/** Traffic sources a chart can be narrowed to — Rybbit's `channel` dimension. */
export type RybbitSource = "all" | "search_ai" | "search" | "ai";
export const RYBBIT_SOURCES: readonly RybbitSource[] = ["all", "search_ai", "search", "ai"];
const SOURCE_CHANNELS: Record<RybbitSource, string[] | null> = {
  all: null,
  search_ai: ["Organic Search", "AI"],
  search: ["Organic Search"],
  ai: ["AI"],
};

export interface RybbitFilter { parameter: string; type: "equals"; value: string[] }

/** The `filters` for a source and, optionally, the hostnames of one host inside a site. */
export function buildFilters(source: RybbitSource, hostnames: string[] | null): RybbitFilter[] {
  const out: RybbitFilter[] = [];
  const ch = SOURCE_CHANNELS[source];
  if (ch) out.push({ parameter: "channel", type: "equals", value: ch });
  if (hostnames?.length) out.push({ parameter: "hostname", type: "equals", value: hostnames });
  return out;
}

/** A UTC hour range [fromHour, toHour] inclusive, as Rybbit's exact datetime pair (end exclusive). */
export function hourRange(fromHour: number, toHour: number): Record<string, string> {
  return { start_datetime: hourLabel(fromHour), end_datetime: hourLabel(toHour + 1), time_zone: "UTC" };
}

export interface RybbitClient {
  listSites(): Promise<RybbitSite[]>;
  /** Hostnames seen on a site over the range, by sessions; at most `limit`. */
  hostnames(siteId: string, range: Record<string, string>, limit?: number): Promise<{ value: string; count: number }[]>;
  /** Hourly series of a site, optionally narrowed by filters. */
  hourly(siteId: string, range: Record<string, string>, filters: RybbitFilter[]): Promise<RybbitPoint[]>;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const n = (v: unknown) => { const x = Number(v); return Number.isFinite(x) ? x : 0; };

export function parseOrganizations(body: unknown): { orgId: string; sites: RybbitSite[] | null }[] {
  if (!Array.isArray(body)) throw new RybbitError("bad_response");
  return body.map(o => {
    if (!isObj(o) || o.id == null) throw new RybbitError("bad_response");
    const orgId = String(o.id);
    const sites = Array.isArray(o.sites) && o.sites.length
      ? o.sites.filter(isObj).map(s => ({ siteId: String(s.id ?? s.siteId), name: String(s.name ?? ""), domain: String(s.domain ?? ""), organizationId: orgId }))
      : null;
    return { orgId, sites };
  });
}

export function parseOrgSites(body: unknown, orgId: string): RybbitSite[] {
  if (!isObj(body) || !Array.isArray(body.sites)) throw new RybbitError("bad_response");
  return body.sites.filter(isObj).map(s => ({ siteId: String(s.siteId ?? s.id), name: String(s.name ?? ""), domain: String(s.domain ?? ""), organizationId: orgId }));
}

export function parseTimeSeries(body: unknown): RybbitPoint[] {
  if (!isObj(body) || !Array.isArray(body.data)) throw new RybbitError("bad_response");
  return body.data.filter(isObj).map(p => ({ time: String(p.time ?? ""), users: n(p.users), sessions: n(p.sessions), pageviews: n(p.pageviews) }));
}

export function parseMetric(body: unknown): { value: string; count: number }[] {
  if (!isObj(body) || !isObj(body.data) || !Array.isArray(body.data.data)) throw new RybbitError("bad_response");
  return body.data.data.filter(isObj).map(r => ({ value: String(r.value ?? ""), count: n(r.count) }));
}

export function createRybbitClient(cfg: RybbitConfig, get: RybbitGet = safeRybbitGet(cfg)): RybbitClient {
  return {
    async listSites() {
      const orgs = parseOrganizations(await get("/api/organizations", {}));
      const out: RybbitSite[] = [];
      for (const o of orgs) {
        out.push(...(o.sites ?? parseOrgSites(await get(`/api/organizations/${encodeURIComponent(o.orgId)}/sites`, {}), o.orgId)));
      }
      return out.filter(s => s.siteId && s.siteId !== "undefined").sort((a, b) => a.domain.localeCompare(b.domain) || a.siteId.localeCompare(b.siteId));
    },
    async hostnames(siteId, range, limit = 100) {
      return parseMetric(await get(`/api/sites/${encodeURIComponent(siteId)}/metric`, { ...range, parameter: "hostname", limit, page: 1 }));
    },
    async hourly(siteId, range, filters) {
      const q: Record<string, string> = { ...range, bucket: "hour" };
      if (filters.length) q.filters = JSON.stringify(filters);
      return parseTimeSeries(await get(`/api/sites/${encodeURIComponent(siteId)}/overview/time-series`, q));
    },
  };
}
