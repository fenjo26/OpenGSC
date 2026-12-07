// Rybbit connection: URL normalisation, answer parsing by shape, error codes, hour maths, the
// request cache, and how hosts are found inside sites (src/lib/rybbit/*, src/lib/chains/rybbitHosts.ts).

import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeRybbitUrl } from "./config";
import { createRybbitClient, buildFilters, hourRange } from "./client";
import { codeFromStatus, buildQuery, RybbitError } from "./transport";
import { parseBucket, hourLabel, lastFullHour } from "./hours";
import { rybbitCached } from "./cache";
import { hostsFromSites } from "../chains/rybbitHosts";

test("normalizeRybbitUrl: origin only, scheme added, paths and credentials refused", () => {
  assert.equal(normalizeRybbitUrl("analytics.example.com"), "https://analytics.example.com");
  assert.equal(normalizeRybbitUrl("http://10.0.0.5:3001/"), "http://10.0.0.5:3001");
  assert.equal(normalizeRybbitUrl("https://a.com/api"), null);
  assert.equal(normalizeRybbitUrl("https://u:p@a.com"), null);
  assert.equal(normalizeRybbitUrl("https://a.com/?x=1"), null);
  assert.equal(normalizeRybbitUrl("ftp://a.com"), null);
  assert.equal(normalizeRybbitUrl(""), null);
});

test("codeFromStatus maps Rybbit's answers onto stable codes", () => {
  assert.equal(codeFromStatus(401), "unauthorized");
  assert.equal(codeFromStatus(403), "unauthorized");
  assert.equal(codeFromStatus(404), "not_found");
  assert.equal(codeFromStatus(429), "rate_limited");
  assert.equal(codeFromStatus(400), "bad_request");
  assert.equal(codeFromStatus(500), "bad_response");
  assert.equal(buildQuery({ a: "1 2", b: 3 }), "?a=1+2&b=3");
});

test("hours: bucket labels are UTC hour numbers, and the running hour is never the last", () => {
  const h = parseBucket("2026-12-07 13:00:00")!;
  assert.equal(hourLabel(h), "2026-12-07 13:00:00");
  assert.equal(parseBucket("nonsense"), null);
  assert.equal(lastFullHour(new Date("2026-12-07T13:59:00Z")), parseBucket("2026-12-07 12:00:00"));
  assert.deepEqual(hourRange(h, h + 1), { start_datetime: "2026-12-07 13:00:00", end_datetime: "2026-12-07 15:00:00", time_zone: "UTC" });
});

test("filters: source → channel, a host inside a site → hostname", () => {
  assert.deepEqual(buildFilters("all", null), []);
  assert.deepEqual(buildFilters("search_ai", ["a.com", "www.a.com"]), [
    { parameter: "channel", type: "equals", value: ["Organic Search", "AI"] },
    { parameter: "hostname", type: "equals", value: ["a.com", "www.a.com"] },
  ]);
});

test("client: sites from organisations (with the per-org fallback), series and metric checked by shape", async () => {
  const calls: string[] = [];
  const get = async (path: string, q: Record<string, string | number>) => {
    calls.push(`${path}?${new URLSearchParams(Object.entries(q).map(([k, v]) => [k, String(v)]))}`);
    if (path === "/api/organizations") return [{ id: "o1", sites: [{ id: 7, domain: "b.com", name: "B" }] }, { id: "o2", sites: [] }];
    if (path === "/api/organizations/o2/sites") return { sites: [{ siteId: 3, domain: "a.com", name: "A" }] };
    if (path.endsWith("/overview/time-series")) return { data: [{ time: "2026-12-07 10:00:00", users: "5", sessions: 6, pageviews: null }] };
    if (path.endsWith("/metric")) return { data: { data: [{ value: "x.a.com", count: 4 }], totalCount: 1 } };
    throw new Error("unexpected " + path);
  };
  const c = createRybbitClient({ url: "https://r", key: "k" }, get);
  assert.deepEqual((await c.listSites()).map(s => [s.siteId, s.domain, s.organizationId]), [["3", "a.com", "o2"], ["7", "b.com", "o1"]]);
  assert.deepEqual(await c.hourly("3", hourRange(1, 2), buildFilters("ai", null)), [{ time: "2026-12-07 10:00:00", users: 5, sessions: 6, pageviews: 0 }]);
  assert.ok(calls.some(u => u.includes("bucket=hour") && u.includes("filters=")));
  assert.deepEqual(await c.hostnames("3", hourRange(1, 2)), [{ value: "x.a.com", count: 4 }]);

  const bad = createRybbitClient({ url: "https://r", key: "k" }, async () => ({ data: "nope" }));
  await assert.rejects(bad.hourly("3", {}, []), (e: unknown) => e instanceof RybbitError && e.code === "bad_response");
  await assert.rejects(bad.listSites(), (e: unknown) => e instanceof RybbitError && e.code === "bad_response");
});

test("hostsFromSites: one tracker on many domains → one host per hostname; www folded; first site wins a shared host", () => {
  const site = (siteId: string, domain: string) => ({ siteId, domain, name: domain, organizationId: "o" });
  const hosts = hostsFromSites([
    { site: site("2", "net.example"), hostnames: [{ value: "a.com", count: 9 }, { value: "www.a.com", count: 1 }, { value: "b.com", count: 5 }] },
    { site: site("1", "solo.com"), hostnames: [{ value: "www.solo.com", count: 3 }] },
    { site: site("3", "quiet.com"), hostnames: [] },
    { site: site("4", "dup.com"), hostnames: [{ value: "b.com", count: 1 }] },
    { site: site("5", "failed.com"), hostnames: null },
  ]);
  assert.deepEqual(hosts, [
    { host: "a.com", siteId: "2", hostnames: ["a.com", "www.a.com"] },
    { host: "b.com", siteId: "2", hostnames: ["b.com"] },
    { host: "failed.com", siteId: "5", hostnames: null },
    { host: "quiet.com", siteId: "3", hostnames: null },
    { host: "solo.com", siteId: "1", hostnames: null },
  ]);
});

test("rybbitCached: concurrent calls share one request; failures are cached briefly", async () => {
  const cfg = { url: "https://cache-test", key: "k" };
  let n = 0;
  const load = async () => { n++; await new Promise(r => setTimeout(r, 5)); return n; };
  const [a, b] = await Promise.all([rybbitCached(cfg, "x", load), rybbitCached(cfg, "x", load)]);
  assert.equal(a, 1); assert.equal(b, 1); assert.equal(n, 1);
  let t = 0;
  const now = () => t;
  await assert.rejects(rybbitCached(cfg, "e", async () => { throw new RybbitError("timeout"); }, 60_000, now));
  t = 10_000;
  await assert.rejects(rybbitCached(cfg, "e", async () => 1, 60_000, now), "still the cached error");
  t = 20_000;
  assert.equal(await rybbitCached(cfg, "e", async () => 2, 60_000, now), 2);
});
