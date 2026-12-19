import { createHash } from "node:crypto";

import { lexer, type MarkedToken, type Token, type Tokens } from "marked";
import { z } from "zod";

import { type Block, type Inline, type PlanContent, planSliceSchema, planStateSchema } from "../../shared/plan.ts";
import { buildSliceSnapshot } from "../library/index.ts";
import { linkTarget } from "./links.ts";

export interface PlanFile {
  name: string;
  text: string;
}

/** Deeper lists, quotes and emphasis than this are shown as their source text. */
const DEEPEST = 20;
const KNOWN = new Set([
  "blockquote", "br", "checkbox", "code", "codespan", "def", "del", "em", "escape", "heading", "hr", "html", "image", "link",
  "list", "list_item", "paragraph", "space", "strong", "table", "text",
]);
const ENTITIES: Readonly<Record<string, string>> = {
  amp: "&", apos: "'", colon: ":", copy: "©", gt: ">", hellip: "…", lt: "<", mdash: "—", middot: "·", nbsp: "\u00a0", ndash: "–", quot: '"', rarr: "→", times: "×",
};

/** The text as every reader of it sees it: with LF line endings, whatever the checkout uses. */
export function normalText(text: string): string {
  return text.replace(/^\uFEFF/, "").replaceAll("\r\n", "\n");
}

export function hashOf(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

/** Turns one plan into numbered blocks. `indexText` is the planning index beside it, which declares the fields a slice may have. */
export function readPlan(file: PlanFile, indexText: string): PlanContent {
  const text = normalText(file.text);
  const { plans: [plan], slices } = snapshotSchema.parse(buildSliceSnapshot({ indexText, plans: [{ name: file.name, text }] }));
  const reader = new BlockReader(file.name, slices);
  try {
    reader.read(lexer(text), { depth: 0, quote: 0 });
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    // The parser ran out of stack on text that nests without end. Its source is still worth showing.
    reader.restart(text);
  }
  return {
    plan: file.name,
    title: plan.title,
    state: plan.state,
    hash: hashOf(text),
    blocks: reader.blocks,
    slices: slices.map((slice) => ({ ...slice, dependsOn: slice.dependsOn.map((item) => item.text) })),
  };
}

const snapshotSchema = z.object({
  plans: z.tuple([z.object({ title: z.string(), state: planStateSchema.nullable() })]),
  slices: z.array(planSliceSchema.extend({ dependsOn: z.array(z.object({ text: z.string() })) })),
});
type ParsedSlices = z.infer<typeof snapshotSchema>["slices"];

interface Place {
  depth: number;
  quote: number;
}

class BlockReader {
  blocks: Block[] = [];
  readonly #plan: string;
  #slices: ParsedSlices;
  /** The text of the heading at each level above the current place. The plan's title is left out, so that renaming it changes nothing. */
  #headings: (string | undefined)[] = [];
  #occurrence = 0;
  readonly #occurrences = new Map<string, number>();
  readonly #copies = new Map<string, number>();
  readonly #anchors = new Map<string, number>();

  constructor(plan: string, slices: ParsedSlices) {
    this.#plan = plan;
    this.#slices = slices;
  }

  restart(text: string): void {
    this.blocks = [];
    this.#headings = [];
    this.#occurrence = 0;
    this.#copies.clear();
    this.blocks.push({ ...this.#place({ depth: 0, quote: 0 }, text), type: "code", language: null, text });
  }

  read(tokens: readonly Token[], place: Place): void {
    for (const token of tokens) {
      if (isKnown(token)) this.#block(token, place);
    }
  }

  #block(token: MarkedToken, place: Place): void {
    const add = (text: string) => this.#place(place, text);
    switch (token.type) {
      case "heading":
        this.#heading(token, place);
        return;
      case "paragraph":
      case "text":
        this.blocks.push({ ...add(token.text), type: "paragraph", text: this.#inline(tokensOf(token)) });
        return;
      case "list":
        this.#list(token, place);
        return;
      case "blockquote":
        if (place.quote < DEEPEST) this.read(token.tokens, { ...place, quote: place.quote + 1 });
        else this.#source(token, place);
        return;
      case "code":
        this.blocks.push({ ...add(token.text), type: "code", language: token.lang?.split(/\s/)[0] ?? null, text: token.text });
        return;
      case "table":
        this.blocks.push({
          ...add(token.raw),
          type: "table",
          align: token.align,
          header: token.header.map((cell) => this.#inline(cell.tokens)),
          rows: token.rows.map((row) => row.map((cell) => this.#inline(cell.tokens))),
        });
        return;
      case "html":
        this.blocks.push({ ...add(token.text), type: "html", text: token.text.trimEnd() });
        return;
      case "hr":
        this.blocks.push({ ...add("---"), type: "rule" });
        return;
      case "space":
      case "def":
      case "br":
      case "checkbox":
      case "codespan":
      case "del":
      case "em":
      case "escape":
      case "image":
      case "link":
      case "list_item":
      case "strong":
        // Blank lines and link definitions show nothing, and the others are only found inside a block.
    }
  }

  #source(token: MarkedToken, place: Place): void {
    this.blocks.push({ ...this.#place(place, token.raw), type: "code", language: null, text: token.raw });
  }

  #heading(token: Tokens.Heading, place: Place): void {
    const text = this.#inline(token.tokens);
    const above = this.#headings.slice(0, token.depth - 1);
    this.#enter(above);
    const base = token.text.toLowerCase().replace(/[^\p{L}\p{N} _-]/gu, "").replaceAll(" ", "-");
    const seen = this.#anchors.get(base) ?? 0;
    this.#anchors.set(base, seen + 1);
    const anchor = seen === 0 ? base : `${base}-${String(seen)}`;
    const slice = token.depth === 2 || token.depth === 3 ? this.#slices.find((one) => one.anchor === anchor) : undefined;
    this.#slices = this.#slices.filter((one) => one !== slice);
    this.blocks.push({ ...this.#place(place, token.text), type: "heading", level: token.depth, anchor, slice: slice?.ref ?? null, text });
    if (token.depth === 1) {
      this.#enter([]);
      return;
    }
    above[token.depth - 1] = plainText(text);
    this.#enter(above);
    const key = JSON.stringify(this.#path());
    this.#occurrence = this.#occurrences.get(key) ?? 0;
    this.#occurrences.set(key, this.#occurrence + 1);
  }

  /** Moves to a place that was counted before, or to the start of the plan. */
  #enter(headings: (string | undefined)[]): void {
    this.#headings = headings;
    this.#occurrence = Math.max(0, (this.#occurrences.get(JSON.stringify(this.#path())) ?? 0) - 1);
  }

  #path(): string[] {
    return this.#headings.filter((heading) => heading !== undefined);
  }

  #place(place: Place, text: string): Pick<Block, "paragraph" | "depth" | "quote"> {
    const hash = hashOf(text.replace(/\s+/g, " ").trim());
    const headings = this.#path();
    const key = JSON.stringify([headings, this.#occurrence, hash]);
    const copy = this.#copies.get(key) ?? 0;
    this.#copies.set(key, copy + 1);
    return { paragraph: { headings, heading: this.#occurrence, hash, copy }, ...place };
  }

  #list(list: Tokens.List, place: Place): void {
    if (place.depth >= DEEPEST) {
      this.#source(list, place);
      return;
    }
    const inside = { ...place, depth: place.depth + 1 };
    for (const [index, item] of list.items.entries()) {
      const rest = item.tokens.filter((token) => token.type !== "checkbox" && token.type !== "space");
      const [lead] = rest;
      const written = lead !== undefined && isKnown(lead) && (lead.type === "text" || lead.type === "paragraph") ? lead : undefined;
      this.blocks.push({
        ...this.#place(inside, written === undefined ? "" : written.text.replace(/^\[[ xX]\] /, "")),
        type: "item",
        number: list.ordered ? Number(list.start) + index : null,
        first: index === 0,
        checked: item.task ? item.checked === true : null,
        text: written === undefined ? [] : this.#inline(tokensOf(written)),
      });
      this.read(written === undefined ? rest : rest.slice(1), inside);
    }
  }

  #inline(tokens: readonly Token[], depth = 0): Inline[] {
    const found: Inline[] = [];
    for (const token of tokens) {
      if (!isKnown(token) || token.type === "checkbox") continue;
      const node = this.#node(token, depth);
      const last = found.at(-1);
      if (node.type === "text" && last?.type === "text") last.text += node.text;
      else found.push(node);
    }
    return found;
  }

  #node(token: MarkedToken, depth: number): Inline {
    switch (token.type) {
      case "br":
        return { type: "break" };
      case "codespan":
        return { type: "code", text: token.text };
      case "image":
        return { type: "image", text: readEntities(token.text) };
      case "text":
        return { type: "text", text: readEntities(token.text) };
      case "escape":
        return { type: "text", text: token.text };
      case "strong":
      case "em":
      case "del":
      case "link": {
        if (depth >= DEEPEST) break;
        const children = this.#inline(token.tokens, depth + 1);
        if (token.type === "link") return { type: "link", target: linkTarget(readEntities(token.href), this.#plan), children };
        return { type: token.type === "strong" ? "strong" : token.type === "em" ? "emphasis" : "deleted", children };
      }
      case "blockquote":
      case "checkbox":
      case "code":
      case "def":
      case "heading":
      case "hr":
      case "html":
      case "list":
      case "list_item":
      case "paragraph":
      case "space":
      case "table":
    }
    return { type: "text", text: token.raw };
  }
}

function isKnown(token: Token): token is MarkedToken {
  return KNOWN.has(token.type);
}

function tokensOf(token: Tokens.Paragraph | Tokens.Text | Tokens.Tag): Token[] {
  return "tokens" in token ? token.tokens : [{ type: "text", raw: token.raw, text: token.text, escaped: false }];
}

function plainText(nodes: readonly Inline[]): string {
  return nodes.map((node) => "children" in node ? plainText(node.children) : node.type === "break" ? " " : node.text).join("").trim();
}

function readEntities(text: string): string {
  return text.replace(/&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|([a-zA-Z]+));/g, (whole, decimal?: string, hex?: string, name?: string) => {
    if (name !== undefined) return (Object.hasOwn(ENTITIES, name) ? ENTITIES[name] : undefined) ?? whole;
    const code = decimal === undefined ? Number.parseInt(hex ?? "", 16) : Number(decimal);
    return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : "\ufffd";
  });
}
