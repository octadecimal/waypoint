import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { readPlan } from "../../server/plans/index.ts";
import { type Block, type Inline, paragraphKey, planContentSchema } from "../../shared/plan.ts";

const PLAN = "# Offline sync\n\n**Status:** active\n\n";
const read = (text: string) => readPlan({ name: "sync.md", text: PLAN + text }, "").blocks.slice(2);

function plain(nodes: readonly Inline[]): string {
  return nodes.map((node) => "children" in node ? plain(node.children) : node.type === "break" ? "\n" : node.text).join("");
}
/** One line per block: its type, its nesting and its text. */
function outline(blocks: readonly Block[]): string[] {
  return blocks.map((block) => {
    const text = block.type === "table" ? [block.header, ...block.rows].map((row) => row.map(plain).join(" | ")).join(" / ")
      : block.type === "rule" ? "" : typeof block.text === "string" ? block.text : plain(block.text);
    return `${"> ".repeat(block.quote)}${"  ".repeat(block.depth)}${block.type}: ${text}`;
  });
}

test("lists keep their nesting, numbers, checks and the blocks inside an item", () => {
  const blocks = read("- [x] done\n- [ ] open\n  1. first\n  2. second\n     - deep\n\n     more about second\n\n     ```js\n     run();\n     ```\n\nAfter.");
  assert.deepEqual(outline(blocks), [
    "  item: done", "  item: open", "    item: first", "    item: second", "      item: deep",
    "    paragraph: more about second", "    code: run();", "paragraph: After.",
  ]);
  const items = blocks.filter((block) => block.type === "item");
  assert.deepEqual(items.map(({ number, checked, first }) => [number, checked, first]), [
    [null, true, true], [null, false, false], [1, null, true], [2, null, false], [null, null, true],
  ]);
});

test("a table keeps its cells and alignment, and a fence keeps its text and language", () => {
  const [table, code] = read("| Key | *Scope* |\n| :-- | --: |\n| `a` | one \\| two |\n\n~~~ts title\n# not a heading\n- not a list\n~~~\n");
  assert.ok(table?.type === "table" && code?.type === "code");
  assert.deepEqual(outline([table]), ["table: Key | Scope / a | one | two"]);
  assert.deepEqual(table.align, ["left", "right"]);
  assert.deepEqual([code.language, code.text], ["ts", "# not a heading\n- not a list"]);
});

test("a paragraph is known by its headings, its text and its place among equal texts", () => {
  const blocks = read("## Slices\n\nSame.\n\nSame.\n\n### Done when\n\nSame.\n\n### Done when\n\nSame.\n\n## Slices\n\nSame.");
  const same = blocks.filter((block) => block.type === "paragraph").map(({ paragraph }) => paragraph);
  assert.deepEqual(same.map(({ headings, heading, copy }) => [headings, heading, copy]), [
    [["Slices"], 0, 0], [["Slices"], 0, 1], [["Slices", "Done when"], 0, 0], [["Slices", "Done when"], 1, 0], [["Slices"], 1, 0],
  ]);
  assert.equal(new Set(same.map(({ hash }) => hash)).size, 1);
  assert.equal(new Set(blocks.map(({ paragraph }) => paragraphKey(paragraph))).size, blocks.length);
});

test("a paragraph keeps its identity when its lines are wrapped again or the plan's title changes", () => {
  const identity = (text: string) => readPlan({ name: "sync.md", text }, "").blocks.at(-1)?.paragraph;
  assert.deepEqual(identity("# One\n\n## Goal\n\nKeep the\nedit."), identity("# Two\r\n\r\n## Goal\r\n\r\nKeep the edit.\r\n"));
  assert.notDeepEqual(identity("# One\n\n## Goal\n\nKeep the edit."), identity("# One\n\n## Goal\n\nKeep the edits."));
});

test("anchors are numbered as GitHub numbers them, and a slice's heading names its slice", () => {
  const { blocks, slices } = readPlan({
    name: "sync.md",
    text: `${PLAN}## Done when\n\n## Done when\n\n### Slice 2: Merge rules\n\n- **Status:** in progress\n- **Merge:** on green\n- **Depends on:** Slice 1\n\nText.`,
  }, "");
  const headings = blocks.filter((block) => block.type === "heading");
  assert.deepEqual(headings.map(({ anchor, slice }) => [anchor, slice]), [
    ["offline-sync", null], ["done-when", null], ["done-when-1", null], ["slice-2-merge-rules", "sync/2"],
  ]);
  assert.deepEqual(slices, [{
    id: "2", ref: "sync/2", title: "Merge rules", state: "in progress", authorizedOn: null, merge: "on green", gates: null,
    anchor: "slice-2-merge-rules", dependsOn: ["Slice 1"],
  }]);
});

const LINKS: readonly [string, object][] = [
  ["https://example.com/a?b=1", { to: "web", url: "https://example.com/a?b=1", host: "example.com" }],
  ["http://example.com", { to: "nowhere" }],
  ["javascript:alert(1)", { to: "nowhere" }],
  ["JavaScript&colon;alert(1)", { to: "nowhere" }],
  ["//example.com/x", { to: "nowhere" }],
  ["file:///C:/secret.txt", { to: "nowhere" }],
  ["#decisions", { to: "plan", plan: "sync.md", anchor: "decisions" }],
  ["carts.md#slice-2", { to: "plan", plan: "carts.md", anchor: "slice-2" }],
  ["./carts.md", { to: "plan", plan: "carts.md", anchor: null }],
  ["mockups/sync/2.html", { to: "file", name: "docs/plans/mockups/sync/2.html" }],
  ["../guide.md", { to: "file", name: "docs/guide.md" }],
  ["../../../../outside.md", { to: "file", name: "outside.md" }],
];
for (const [href, expected] of LINKS) {
  test(`a link to ${href} leads to the right kind of place`, () => {
    const [block] = read(`[text](<${href}>)`);
    assert.ok(block?.type === "paragraph");
    const [link] = block.text;
    assert.ok(link?.type === "link");
    assert.deepEqual(link.target, expected);
  });
}

test("HTML and images are text, and entities and escapes are read", () => {
  const blocks = read("<script>alert(1)</script>\n\nA <b onclick=x>bold</b> &amp; \\* &#8212; &unknown; ![chart](https://example.com/x.png)");
  assert.deepEqual(outline(blocks), ["html: <script>alert(1)</script>", "paragraph: A <b onclick=x>bold</b> & * \u2014 &unknown; chart"]);
});

const HOSTILE: readonly [string, string][] = [
  ["quotes", `${">".repeat(20_000)} x`],
  ["lists", Array.from({ length: 800 }, (_, depth) => `${"  ".repeat(depth)}- x`).join("\n")],
  ["emphasis", `${"*a ".repeat(5_000)}b${" a*".repeat(5_000)}`],
  ["brackets", "[".repeat(20_000)],
];
for (const [label, text] of HOSTILE) {
  test(`very deep ${label} give a shallow tree that still holds the text`, () => {
    const content = planContentSchema.parse(readPlan({ name: "sync.md", text: PLAN + text }, ""));
    assert.ok(content.blocks.length > 0);
    for (const { depth, quote } of content.blocks) assert.ok(depth <= 20 && quote <= 20);
    assert.ok(JSON.stringify(content).length < 100 * text.length);
  });
}

test("every plan of this repository is read whole", () => {
  const folder = join(import.meta.dirname, "..", "..", "..", "docs", "plans");
  const names = readdirSync(folder).filter((name) => name.endsWith(".md"));
  assert.ok(names.length > 5);
  for (const name of names) {
    const text = readFileSync(join(folder, name), "utf8");
    const { blocks, title } = planContentSchema.parse(readPlan({ name, text }, ""));
    assert.ok(text.includes(title));
    const headings = text.replaceAll(/^(`{3,}|~{3,}).*?^\1/gms, "").match(/^#{1,6} /gm) ?? [];
    assert.equal(blocks.filter((block) => block.type === "heading").length, headings.length, name);
  }
});
