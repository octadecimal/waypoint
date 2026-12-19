import { z } from "zod";

import { countSchema, hashSchema, planNameSchema, sliceRefSchema, timeSchema } from "./values.ts";

export const planStateSchema = z.enum(["proposed", "active", "complete", "superseded"]);
export const sliceStateSchema = z.enum(["proposed", "authorized", "in progress", "merged", "not kept", "superseded"]);

/** Where a version of a plan is: the default branch, or a linked Git worktree that changed it. */
export const planSourceSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("default") }),
  z.object({ kind: z.literal("worktree"), id: hashSchema, branch: z.string().nullable() }),
]);
export type PlanSource = z.infer<typeof planSourceSchema>;

/** One version of one plan, without its text. `hash` is the hash of that text. */
export const planVersionSchema = z.object({
  plan: planNameSchema,
  source: planSourceSchema,
  title: z.string(),
  state: planStateSchema.nullable(),
  hash: hashSchema,
});
export type PlanVersion = z.infer<typeof planVersionSchema>;

/**
 * Which paragraph of a plan is meant. `headings` is the path of headings above it, and `heading` counts the
 * places with that same path. `hash` is the hash of its text, and `copy` counts equal texts in one place.
 */
export const paragraphSchema = z.object({
  headings: z.array(z.string()).max(6),
  heading: countSchema,
  hash: hashSchema,
  copy: countSchema,
});
export type Paragraph = z.infer<typeof paragraphSchema>;

export function paragraphKey({ headings, heading, hash, copy }: Paragraph): string {
  return JSON.stringify([headings, heading, hash, copy]);
}

/** Where a link in a plan leads. Only `web` has an address, which is always `https`. `file` is never opened. */
export const linkTargetSchema = z.discriminatedUnion("to", [
  z.object({ to: z.literal("web"), url: z.url({ protocol: /^https$/ }), host: z.string() }),
  z.object({ to: z.literal("plan"), plan: planNameSchema, anchor: z.string().nullable() }),
  z.object({ to: z.literal("file"), name: z.string() }),
  z.object({ to: z.literal("nowhere") }),
]);
export type LinkTarget = z.infer<typeof linkTargetSchema>;

/** Text inside a block, as a tree. It holds no HTML, and an image is only its description. */
export type Inline =
  | { type: "text" | "code" | "image"; text: string }
  | { type: "break" }
  | { type: "strong" | "emphasis" | "deleted"; children: Inline[] }
  | { type: "link"; target: LinkTarget; children: Inline[] };
export const inlineSchema: z.ZodType<Inline> = z.lazy(() => z.discriminatedUnion("type", [
  z.object({ type: z.enum(["text", "code", "image"]), text: z.string() }),
  z.object({ type: z.literal("break") }),
  z.object({ type: z.enum(["strong", "emphasis", "deleted"]), children: z.array(inlineSchema) }),
  z.object({ type: z.literal("link"), target: linkTargetSchema, children: z.array(inlineSchema) }),
]));

const place = {
  paragraph: paragraphSchema,
  /** How many list items hold this block, with an item counted in its own depth, and how many quotes. */
  depth: countSchema,
  quote: countSchema,
};
const cellsSchema = z.array(z.array(inlineSchema));
/** One numbered part of a plan. Its number is its position in the plan's list of blocks. */
export const blockSchema = z.discriminatedUnion("type", [
  z.object({ ...place, type: z.literal("heading"), level: z.int().min(1).max(6), anchor: z.string(), slice: sliceRefSchema.nullable(), text: z.array(inlineSchema) }),
  z.object({ ...place, type: z.literal("paragraph"), text: z.array(inlineSchema) }),
  z.object({
    ...place,
    type: z.literal("item"),
    /** The item's number in an ordered list. */
    number: countSchema.nullable(),
    /** Whether this item starts a list, rather than continuing the one before it. */
    first: z.boolean(),
    checked: z.boolean().nullable(),
    text: z.array(inlineSchema),
  }),
  z.object({ ...place, type: z.literal("code"), language: z.string().nullable(), text: z.string() }),
  z.object({ ...place, type: z.literal("table"), align: z.array(z.enum(["left", "center", "right"]).nullable()), header: cellsSchema, rows: z.array(cellsSchema) }),
  z.object({ ...place, type: z.literal("html"), text: z.string() }),
  z.object({ ...place, type: z.literal("rule") }),
]);
export type Block = z.infer<typeof blockSchema>;

/** A slice as its plan describes it. */
export const planSliceSchema = z.object({
  id: z.string(),
  ref: sliceRefSchema,
  title: z.string(),
  state: sliceStateSchema,
  authorizedOn: z.string().nullable(),
  merge: z.enum(["on green", "after testing"]).nullable(),
  gates: z.string().nullable(),
  anchor: z.string(),
  dependsOn: z.array(z.string()),
});

/** What follows from a plan's name and text alone. */
export const planContentSchema = z.object({
  ...planVersionSchema.omit({ source: true }).shape,
  blocks: z.array(blockSchema),
  slices: z.array(planSliceSchema),
});
export type PlanContent = z.infer<typeof planContentSchema>;

/** The whole text of one version of a plan. It is not a live section: a page asks for it when it opens the plan. */
export const planDocumentSchema = z.object({ ...planContentSchema.shape, projectId: hashSchema, source: planSourceSchema });
export type PlanDocument = z.infer<typeof planDocumentSchema>;

/** A proposed plan that a person marked as read, for that exact text. */
export const planReadSchema = z.object({ projectId: hashSchema, plan: planNameSchema, hash: hashSchema, readAt: timeSchema });
