import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  CONNECT_DEFAULT_DAYS, GA4_SCOPE, GSC_SCOPE, connectExpiry, decideConnect, decodeFlow, encodeFlow,
  isConnectState, linkUsable, newConnectState, newPkce, sameState,
} from "./policy";

const NOW = Date.UTC(2026, 11, 24);
const DAY = 86_400_000;
const facts = { linkEmail: "", email: "client@example.com", emailVerified: true, scope: `openid ${GSC_SCOPE} ${GA4_SCOPE}`, lastingAccess: true };

test("a link is usable once, and only before it expires", () => {
  const live = { usedAt: null, expiresAt: new Date(NOW + 1) };
  assert.equal(linkUsable(live, NOW), true);
  assert.equal(linkUsable({ ...live, expiresAt: new Date(NOW) }, NOW), false);
  assert.equal(linkUsable({ ...live, usedAt: new Date(NOW - 1) }, NOW), false);
  assert.equal(linkUsable(null, NOW), false);
});

test("expiry accepts only the offered values", () => {
  assert.equal(connectExpiry(30, NOW).getTime(), NOW + 30 * DAY);
  for (const bad of [9999, -1, "x", undefined, null]) assert.equal(connectExpiry(bad, NOW).getTime(), NOW + CONNECT_DEFAULT_DAYS * DAY);
});

test("our state is recognised and NextAuth's is not", () => {
  assert.equal(isConnectState(newConnectState()), true);
  assert.equal(isConnectState("eyJhbGciOiJkaXIi.x.y"), false);
  assert.equal(isConnectState(null), false);
});

test("PKCE challenge is the S256 of the verifier", () => {
  const { verifier, challenge } = newPkce();
  assert.ok(verifier.length >= 43);
  assert.equal(challenge, createHash("sha256").update(verifier).digest("base64url"));
});

test("the flow cookie round-trips and rejects junk", () => {
  const flow = { state: newConnectState(), verifier: newPkce().verifier, token: "ogcl_" + "a".repeat(48) };
  assert.deepEqual(decodeFlow(encodeFlow(flow)), flow);
  for (const bad of [null, "", "a.b.c", encodeFlow(flow) + ".x"]) assert.equal(decodeFlow(bad), null);
  assert.equal(sameState(flow.state, flow.state), true);
  assert.equal(sameState(flow.state, newConnectState()), false);
});

test("a link restricted to an address takes only that verified address", () => {
  assert.equal(decideConnect(facts), "connected");
  assert.equal(decideConnect({ ...facts, linkEmail: "Client@Example.com" }), "connected");
  assert.equal(decideConnect({ ...facts, linkEmail: "other@example.com" }), "wrong_account");
  assert.equal(decideConnect({ ...facts, linkEmail: "client@example.com", emailVerified: false }), "wrong_account");
});

test("one data scope is enough, none is refused, and access must last", () => {
  assert.equal(decideConnect({ ...facts, scope: `openid ${GA4_SCOPE}` }), "connected");
  assert.equal(decideConnect({ ...facts, scope: "openid email profile" }), "no_access");
  assert.equal(decideConnect({ ...facts, lastingAccess: false }), "failed");
});
