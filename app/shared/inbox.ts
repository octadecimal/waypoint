import { z } from "zod";

import { paragraphSchema, planReadSchema, planSourceSchema } from "./plan.ts";
import { hashSchema, lineSchema, planNameSchema, providerSchema, sliceRefSchema, textSchema, timeSchema } from "./values.ts";

const idSchema = z.uuid();

export const optionSchema = z.object({
  id: lineSchema(40),
  label: lineSchema(120),
  /** What choosing it leads to. */
  effect: textSchema(400).nullable(),
  suggested: z.boolean(),
});

/** What an agent writes when it asks or revises a question. */
export const questionTextSchema = z.object({
  text: textSchema(500),
  detail: textSchema(2000).nullable(),
  options: z.array(optionSchema).max(6).refine((options) => new Set(options.map(({ id }) => id)).size === options.length, "Give each option its own id."),
  allowText: z.boolean(),
});

/**
 * Something an agent wants to know. A question that must be answered in the agent's own chat has
 * `answerIn: "chat"`, and nothing may reply to it here.
 */
export const questionSchema = z.object({
  id: idSchema,
  projectId: hashSchema,
  plan: planNameSchema.nullable(),
  sliceRef: sliceRefSchema.nullable(),
  provider: providerSchema,
  ...questionTextSchema.shape,
  revision: z.int().positive(),
  /** The text before the last revision, and why it changed. */
  previous: z.object({ text: textSchema(500), reason: textSchema(400).nullable(), changedAt: timeSchema }).nullable(),
  askedAt: timeSchema,
  answerIn: z.enum(["dashboard", "chat"]),
  state: z.enum(["open", "answered", "withdrawn", "dismissed"]),
});
export type Question = z.infer<typeof questionSchema>;

/** A chosen option, a note, or both. */
export const replyBodySchema = z.object({ option: lineSchema(40).nullable(), note: textSchema(4000).nullable() })
  .refine(({ option, note }) => option !== null || note !== null, "Choose an option or write a note.");

export const replyTargetSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("question"), questionId: idSchema, revision: z.int().positive() }),
  z.object({
    kind: z.literal("paragraph"),
    projectId: hashSchema,
    plan: planNameSchema,
    source: planSourceSchema,
    paragraph: paragraphSchema,
    /** The start of the paragraph's text, to show after it changed. */
    excerpt: z.string().max(400),
  }),
]);

/** A reply to a question, or a comment on a plan. Nothing in it is a command. */
export const replySchema = z.object({
  id: idSchema,
  target: replyTargetSchema,
  body: replyBodySchema,
  /** Rises with each edit, so that an edit can name the version it saw. */
  version: z.int().positive(),
  state: z.enum(["waiting", "picked-up", "done", "outdated"]),
  from: z.discriminatedUnion("kind", [z.object({ kind: z.literal("pc") }), z.object({ kind: z.literal("device"), name: lineSchema(60) })]),
  delivery: z.literal("checkpoint"),
  sentAt: timeSchema,
  pickedUpAt: timeSchema.nullable(),
  /** The agent that took it. */
  pickedUpBy: providerSchema.nullable(),
  doneAt: timeSchema.nullable(),
  outdatedAt: timeSchema.nullable(),
  result: lineSchema(400).nullable(),
});
export type Reply = z.infer<typeof replySchema>;

/** The section `inbox`. */
export const inboxSectionSchema = z.object({
  questions: z.array(questionSchema),
  replies: z.array(replySchema),
  readPlans: z.array(planReadSchema),
});
export type InboxSection = z.infer<typeof inboxSectionSchema>;
