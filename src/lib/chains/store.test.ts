// The chain reads against a scratch sqlite database through the real Prisma client. The point of
// the first test is README trap #1: DailyMetric holds a rollup per search type, per-page rows and a
// query×page summary side by side, and only the web rollup is the site's search traffic.
//
// ./store imports the Prisma client at module load, and the client opens whatever DATABASE_URL
// names at that moment — so it is imported dynamically, after the environment points at the file.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { localYmd, shiftYmd } from "../periodWindow";

const dir = mkdtempSync(join(tmpdir(), "opengsc-chains-"));
type Db = Awaited<typeof import("../prisma")>["prisma"];
let prisma: Db;
let store: typeof import("./store");
let groups: typeof import("./groups");
let G1 = "";
const day = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`);
// A day inside every window: five days back is past the two-day final-data lag.
const D = shiftYmd(localYmd(new Date()), -5);

before(async () => {
  process.env.DATABASE_URL = `file:${join(dir, "scratch.db")}`;
  ({ prisma } = await import("../prisma"));
  store = await import("./store");
  groups = await import("./groups");

  await prisma.$executeRawUnsafe(`CREATE TABLE Site (id TEXT PRIMARY KEY, userId TEXT, url TEXT, siteId TEXT, hidden BOOLEAN NOT NULL DEFAULT 0, archivedAt DATETIME)`);
  await prisma.$executeRawUnsafe(`CREATE TABLE DailyMetric (id TEXT PRIMARY KEY, siteId TEXT, date DATETIME NOT NULL, url TEXT NOT NULL, query TEXT NOT NULL, searchType TEXT NOT NULL DEFAULT 'web', clicks INTEGER NOT NULL, impressions INTEGER NOT NULL, ctr DOUBLE NOT NULL, position DOUBLE NOT NULL)`);
  await prisma.$executeRawUnsafe(`CREATE TABLE SiteMove (id TEXT PRIMARY KEY, userId TEXT, fromSiteId TEXT, toSiteId TEXT, date DATETIME, reason TEXT, redirect301 BOOLEAN, note TEXT, createdAt DATETIME)`);
  await prisma.$executeRawUnsafe(`CREATE TABLE ChainGroup (id TEXT PRIMARY KEY, userId TEXT NOT NULL, name TEXT NOT NULL, autoAdd BOOLEAN NOT NULL DEFAULT 1, createdAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP)`);
  await prisma.$executeRawUnsafe(`CREATE TABLE ChainMember (id TEXT PRIMARY KEY, userId TEXT NOT NULL, groupId TEXT NOT NULL, host TEXT NOT NULL, addedBy TEXT NOT NULL DEFAULT 'manual', addedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE(userId, host))`);
  await prisma.$executeRawUnsafe(`CREATE TABLE ChainSwitch (id TEXT PRIMARY KEY, userId TEXT NOT NULL, groupId TEXT, kind TEXT NOT NULL, fromHost TEXT NOT NULL, toHost TEXT, hour DATETIME NOT NULL, riseHour DATETIME, fromBaseline INTEGER NOT NULL, fromLast INTEGER NOT NULL, toLast INTEGER, autoAdded BOOLEAN NOT NULL DEFAULT 0, createdAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE(userId, fromHost, hour))`);

  const site = (id: string, userId: string, hidden = false, archived = false) =>
    prisma.$executeRawUnsafe(`INSERT INTO Site (id, userId, url, siteId, hidden, archivedAt) VALUES (?, ?, ?, ?, ?, ?)`,
      id, userId, `https://${id}.com/`, `https://${id}.com/`, hidden ? 1 : 0, archived ? day("2026-01-01") : null);
  for (const id of ["s1", "s2", "a1", "a2", "live"]) await site(id, "u1");
  await site("old", "u1", false, true);
  await site("hid", "u1", true, false);
  await site("foreign", "u2");

  const metric = (siteId: string, url: string, query: string, clicks: number, searchType = "web") =>
    ({ siteId, date: day(D), url, query, searchType, clicks, impressions: clicks * 10, ctr: 0.1, position: 5 });
  await prisma.dailyMetric.createMany({ data: [
    metric("s1", "", "", 10),                                       // the web rollup — the only real total
    metric("s1", "", "", 100, "discover"),                          // another search type's rollup
    metric("s1", "https://s1.com/page", "", 1000),                  // a page row
    metric("s1", "https://s1.com/page", "some query", 10_000),      // the query×page summary
    metric("a1", "", "", 7),
    metric("a2", "", "", 3),
    metric("live", "", "", 4),
  ] });

  await store.dailyRollup([], D); // empty input reads nothing
  await prisma.$executeRawUnsafe(`INSERT INTO SiteMove (id, userId, fromSiteId, toSiteId, date, reason, redirect301, note, createdAt) VALUES ('m1', 'u1', 'a1', 'a2', ?, 'other', 0, NULL, ?)`, day(D), new Date());
  // The chain: two hosts with OpenGSC sites and one that only exists in Rybbit.
  G1 = await groups.createGroup("u1", "Alpha", ["https://www.a1.com/", "a2.com", "ghost.io"]);
  await prisma.chainSwitch.create({ data: { userId: "u1", groupId: G1, kind: "switch", fromHost: "a1.com", toHost: "a2.com", hour: day(D), fromBaseline: 10, fromLast: 0, toLast: 9 } });
});

after(async () => {
  await prisma?.$disconnect();
});

test("dailyRollup reads the web rollup only, and answers for a site without rows", async () => {
  const out = await store.dailyRollup(["s1", "s2"], shiftYmd(D, -1));
  assert.deepEqual(out.get("s1")!.map(r => r.clicks), [10]);
  assert.equal(out.get("s1")![0].day, D);
  assert.deepEqual(out.get("s2"), []);
});

test("portfolioChains: chains, live sites without a chain, hidden/archived counted apart", async () => {
  const o = await store.portfolioChains("u1", "28d");
  assert.ok(!("needsDbPush" in o));
  assert.equal(o.chains.length, 1);
  assert.equal(o.chains[0].name, "Alpha");
  assert.deepEqual(o.chains[0].sites.map(s => s.id), ["a1", "a2"]);
  assert.deepEqual(o.chains[0].hostsWithoutSite, ["ghost.io"]);
  assert.equal(o.chains[0].curr?.clicks, 10);
  assert.equal(o.chains[0].prev, null);
  assert.equal(o.movesInPeriod, 1);
  assert.equal(o.switchesInPeriod, 1);
  assert.deepEqual(o.unchained.map(s => s.id), ["s1", "live", "s2"]); // by clicks, no data last
  assert.equal(o.unchained.find(s => s.id === "s2")!.curr, null);
  assert.equal(o.hiddenUnchainedCount, 2);
  assert.ok(!o.unchained.some(s => s.id === "foreign"));
});

test("chainScope: a chain by its id, unchained, and nothing for an unknown id", async () => {
  const c = await store.chainScope("u1", G1, "28d", "clicks", 12);
  assert.equal(c?.kind, "chain");
  assert.deepEqual(c!.sites.map(s => s.id), ["a1", "a2"]);
  assert.equal(c!.moves.length, 1);
  assert.deepEqual(c!.markers, D >= c!.window.curr.from && D <= c!.window.curr.to ? [D] : []);
  const row = c!.series.find(r => r.date === D)!;
  assert.equal(row.a1, 7);
  assert.equal(row.a2, 3);

  const u = await store.chainScope("u1", "unchained", "28d", "clicks", 1);
  assert.equal(u?.kind, "unchained");
  assert.equal(u!.sites.length, 3);
  assert.equal(u!.shown, 1);
  assert.equal(u!.restCount, 2);

  assert.equal(await store.chainScope("u1", "foreign", "28d", "clicks", 12), null);
  const r = await store.chainsResponse("u1", { scope: "foreign" });
  assert.ok(!("needsDbPush" in r) && r.scope === null && r.scopeError === "not_found");
});

test("groups: a host belongs to one chain; hosts are normalised; another user's chain is out of reach", async () => {
  assert.equal(groups.normalizeHost("https://WWW.Example.com/path"), "example.com");
  assert.equal(groups.normalizeHost("sc-domain:shop.io"), "shop.io");
  assert.equal(groups.normalizeHost("not a host"), null);
  const g2 = await groups.createGroup("u1", "Beta");
  await assert.rejects(groups.addMember("u1", g2, "a2.com"), (e: { code?: string }) => e.code === "host_taken");
  assert.equal(await groups.addMember("u1", G1, "a2.com"), "a2.com", "same chain — a no-op");
  await assert.rejects(groups.addMember("u2", g2, "x.com"), (e: { code?: string }) => e.code === "not_found");
  await groups.deleteGroup("u1", g2);
  const list = await groups.listGroups("u1");
  assert.deepEqual(list?.map(g => g.name), ["Alpha"]);
  assert.deepEqual(list?.[0].members.map(m => m.host), ["a1.com", "a2.com", "ghost.io"]);
});
