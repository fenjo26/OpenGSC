import assert from "node:assert/strict";
import { test } from "node:test";
import { countDeltas, domainLogRetentionSql, hostOf, hostUrlPrefixes, urlHasHost } from "./webhookStats";

test("a new page counts once, and a repeat does not", () => {
  const first = countDeltas({
    url: "https://example.com/a",
    domainName: "example.com",
    urlSeen: false,
    hostSeen: false,
  });
  assert.deepEqual(first, { pages: 1, subdomains: 0 });
  const again = countDeltas({
    url: "https://example.com/a",
    domainName: "example.com",
    urlSeen: true,
    hostSeen: true,
  });
  assert.deepEqual(again, { pages: 0, subdomains: 0 });
});

test("a new subdomain counts once, the apex does not", () => {
  assert.deepEqual(
    countDeltas({
      url: "https://shop.example.com/x",
      domainName: "https://example.com",
      urlSeen: false,
      hostSeen: false,
    }),
    { pages: 1, subdomains: 1 },
  );
  assert.deepEqual(
    countDeltas({
      url: "https://shop.example.com/y",
      domainName: "example.com",
      urlSeen: false,
      hostSeen: true,
    }),
    { pages: 1, subdomains: 0 },
  );
  assert.equal(hostOf("/just-a-path"), null);
});

test("a host match is the hostname, not a piece of another address", () => {
  const host = "shop.example.com";
  assert.equal(urlHasHost("https://shop.example.com/x", host), true);
  assert.equal(urlHasHost("https://Shop.Example.com/x", host), true);
  assert.equal(urlHasHost("http://shop.example.com:8443/x", host), true);
  assert.equal(urlHasHost("https://example.com/?next=https://shop.example.com/", host), false);
  assert.equal(urlHasHost("https://shop.example.com.evil/x", host), false);
  assert.equal(urlHasHost("https://notshop.example.com/x", host), false);

  const { equals, startsWith } = hostUrlPrefixes(host);
  const stored = [
    "https://example.com/?next=https://shop.example.com/",
    "https://shop.example.com.evil/x",
    "https://shop.example.com/real",
    "http://shop.example.com:8443/a",
  ];
  const hit = stored.filter(
    (url) => equals.includes(url) || startsWith.some((prefix) => url.startsWith(prefix)),
  );
  assert.deepEqual(hit, ["https://shop.example.com/real", "http://shop.example.com:8443/a"]);
});

test("log cleanup is limited to one domain", () => {
  const sql = domainLogRetentionSql();
  assert.match(sql, /WHERE "domainId" = \?/);
  assert.doesNotMatch(sql, /DELETE FROM "IndexerLog" WHERE "id" NOT IN/);
});
