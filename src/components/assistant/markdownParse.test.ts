import assert from "node:assert/strict";
import { test } from "node:test";
import { inlineTokens, parseMarkdown } from "./markdownParse";

test("bold, code and http links become tokens; anything else stays text", () => {
  assert.deepEqual(inlineTokens("a **b** `c` [d](https://e.com/f)"), [
    { type: "text", text: "a " }, { type: "strong", text: "b" }, { type: "text", text: " " },
    { type: "code", text: "c" }, { type: "text", text: " " }, { type: "link", label: "d", href: "https://e.com/f" },
  ]);
});

test("a javascript: link is not a link", () => {
  const tokens = inlineTokens("[x](javascript:alert(1))");
  assert.ok(tokens.every(t => t.type === "text"));
});

test("lists, tables and headings group into blocks", () => {
  const blocks = parseMarkdown("## Title\n- one\n- two\n\n| a | b |\n|---|---|\n| 1 | 2 |\n1. first\n2. second");
  assert.deepEqual(blocks, [
    { kind: "p", text: "**Title**" },
    { kind: "list", ordered: false, items: ["one", "two"] },
    { kind: "table", head: ["a", "b"], rows: [["1", "2"]] },
    { kind: "list", ordered: true, items: ["first", "second"] },
  ]);
});
