// The model's answer as text: paragraphs, lists, pipe tables, **bold**, `code` and http(s) links.
//
// Deliberately small. This is a chat window in an analytics app, not a document viewer. The
// markup it understands is turned into plain tokens that AssistantMarkdown.tsx renders as React
// nodes — model output never reaches dangerouslySetInnerHTML.
//
// Pure: no React, so the test imports it without a renderer.

export type InlineToken =
  | { type: "text"; text: string }
  | { type: "strong"; text: string }
  | { type: "code"; text: string }
  | { type: "link"; label: string; href: string };

/** **bold**, `code` and [label](https://…) — the three a chat answer actually uses. */
const TOKEN = /(\*\*[^*\n]+\*\*|`[^`\n]+`|\[[^\]\n]+\]\((https?:\/\/[^\s)]+)\))/g;

/** One run of text as tokens. Anything that is not markup stays text, markup signs included. */
export function inlineTokens(text: string): InlineToken[] {
  const out: InlineToken[] = [];
  const re = new RegExp(TOKEN.source, "g");
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) out.push({ type: "text", text: text.slice(last, m.index) });
    const tok = m[0];
    if (tok.startsWith("**")) out.push({ type: "strong", text: tok.slice(2, -2) });
    else if (tok.startsWith("`")) out.push({ type: "code", text: tok.slice(1, -1) });
    else out.push({ type: "link", label: tok.slice(1, tok.indexOf("]")), href: m[2] });
    last = m.index + tok.length;
  }
  if (last < text.length) out.push({ type: "text", text: text.slice(last) });
  return out;
}

const isListRow = (line: string): boolean => /^\s*(?:[-*•]|\d+[.)])\s+\S/.test(line);
const splitRow = (line: string): string[] => line.replace(/^\s*\|/, "").replace(/\|\s*$/, "").split("|").map(c => c.trim());
const isSeparator = (line: string): boolean => /^\s*\|?\s*:?-{2,}/.test(line);

export type Block =
  | { kind: "p"; text: string }
  | { kind: "list"; ordered: boolean; items: string[] }
  | { kind: "table"; head: string[]; rows: string[][] };

/** Markdown into blocks: a paragraph is a line, consecutive table lines and list rows group. */
export function parseMarkdown(text: string): Block[] {
  const blocks: Block[] = [];
  const lines = String(text ?? "").replace(/\r\n/g, "\n").split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) continue;
    if (line.trim().startsWith("|")) {
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().startsWith("|")) {
        if (!isSeparator(lines[i])) rows.push(splitRow(lines[i]));
        i++;
      }
      i--;
      if (rows.length) blocks.push({ kind: "table", head: rows[0], rows: rows.slice(1) });
      continue;
    }
    if (isListRow(line)) {
      const ordered = /^\s*\d+[.)]/.test(line);
      const items: string[] = [];
      while (i < lines.length && isListRow(lines[i])) {
        items.push(lines[i].replace(/^\s*(?:[-*•]|\d+[.)])\s+/, ""));
        i++;
      }
      i--;
      blocks.push({ kind: "list", ordered, items });
      continue;
    }
    const heading = /^#{1,4}\s+(.*)$/.exec(line);
    if (heading) blocks.push({ kind: "p", text: `**${heading[1].trim()}**` });
    else blocks.push({ kind: "p", text: line });
  }
  return blocks;
}
