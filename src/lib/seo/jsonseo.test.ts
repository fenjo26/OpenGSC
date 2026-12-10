// jsonseo mapping — pure, no network. What is worth pinning is where a mistake is silent:
// a mobile default leaking into desktop rank history, Moscow answered as "Russia", a per-click
// URL token making the same page look new every run, and a short answer read as a full miss.

import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanSerpUrl, jsonseoErrorText, jsonseoParams, mapJsonseoAnswer } from "./jsonseo";
import { isTransientRankError } from "../rankFallback";

test("google params: desktop forced, pages from depth, gl/hl passed", () => {
  const p = jsonseoParams("google", "nv casino", { gl: "GR", hl: "el", num: 100 });
  assert.ok(!("error" in p));
  const q = p as URLSearchParams;
  assert.equal(q.get("device"), "desktop");
  assert.equal(q.get("pages"), "10");
  assert.equal(q.get("gl"), "gr");
  assert.equal(q.get("hl"), "el");
});

test("pages are capped at the API's 20", () => {
  const q = jsonseoParams("google", "x", { num: 500 }) as URLSearchParams;
  assert.equal(q.get("pages"), "20");
});

test("yandex uses the country region, not the API's Moscow default", () => {
  const q = jsonseoParams("yandex", "купить ноутбук", { gl: "ru" }) as URLSearchParams;
  assert.equal(q.get("lr"), "225");
  assert.equal(q.get("zone"), "ru");
  const bad = jsonseoParams("yandex", "x", { gl: "fr" });
  assert.ok("error" in bad);
});

test("bing market is language-COUNTRY", () => {
  const q = jsonseoParams("bing", "x", { gl: "de", hl: "de" }) as URLSearchParams;
  assert.equal(q.get("mkt"), "de-DE");
});

test("srsltid is stripped, other params kept", () => {
  assert.equal(cleanSerpUrl("https://a.ru/p/?srsltid=AY6E&x=1"), "https://a.ru/p/?x=1");
  assert.equal(cleanSerpUrl("https://a.ru/p/"), "https://a.ru/p/");
});

test("mapping: organic order becomes position, www dropped from domain", () => {
  const r = mapJsonseoAnswer("google", "k", {
    pages: 1, exhausted: true,
    results: [{ url: "https://www.a.ru/x", title: "A", passage: "s" }, { url: "https://b.ru/" }, { title: "no url" }],
  }, 10, 1);
  assert.deepEqual(r.results.map((x) => [x.position, x.domain]), [[1, "a.ru"], [2, "b.ru"]]);
  assert.equal(r.provider, "jsonseo");
  assert.equal(r.incomplete, undefined);
});

test("fewer pages than asked, SERP not exhausted → incomplete", () => {
  const r = mapJsonseoAnswer("google", "k", { pages: 3, exhausted: false, results: Array.from({ length: 30 }, (_, i) => ({ url: `https://s${i}.com/` })) }, 100, 10);
  assert.equal(r.incomplete, true);
  const done = mapJsonseoAnswer("google", "k", { pages: 3, exhausted: true, results: [{ url: "https://s.com/" }] }, 100, 10);
  assert.equal(done.incomplete, undefined);
});

test("next_unresolvable is a failure even though exhausted is set", () => {
  const r = mapJsonseoAnswer("google", "k", { pages: 5, exhausted: true, exhausted_reason: "next_unresolvable", results: Array.from({ length: 45 }, (_, i) => ({ url: `https://s${i}.com/` })) }, 100, 10);
  assert.equal(r.incomplete, true);
});

test("a thin unexplained page (2 rows, not exhausted) is incomplete; a real short SERP is not", () => {
  const thin = mapJsonseoAnswer("bing", "k", { pages: 1, exhausted: false, results: [{ url: "https://a.gr/" }, { url: "https://b.gr/" }] }, 10, 1);
  assert.equal(thin.incomplete, true);
  const nine = mapJsonseoAnswer("google", "k", { pages: 1, exhausted: false, results: Array.from({ length: 9 }, (_, i) => ({ url: `https://s${i}.com/` })) }, 10, 1);
  assert.equal(nine.incomplete, undefined);
  const ended = mapJsonseoAnswer("google", "k", { pages: 1, exhausted: true, exhausted_reason: "no_next_link", results: [{ url: "https://a.com/" }] }, 10, 1);
  assert.equal(ended.incomplete, undefined);
});

test("errors: 429/503 retried, balance and key not", () => {
  assert.ok(isTransientRankError(jsonseoErrorText(503, '{"message":"Получить выдачу не удалось"}')));
  assert.ok(isTransientRankError(jsonseoErrorText(429, "{}")));
  assert.ok(!isTransientRankError(jsonseoErrorText(402, '{"message":"Недостаточно средств"}')));
  assert.ok(!isTransientRankError(jsonseoErrorText(403, '{"message":"Ключ недействителен"}')));
  assert.match(jsonseoErrorText(402, '{"message":"Недостаточно средств"}'), /insufficient balance — Недостаточно средств/);
});
