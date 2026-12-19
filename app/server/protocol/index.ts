import { z } from "zod";

import { planContentSchema } from "../../shared/plan.ts";
import { projectSectionSchema } from "../../shared/project.ts";
import { quotaPoolSchema, quotaSectionSchema } from "../../shared/quota.ts";
import { countSchema, hashSchema } from "../../shared/values.ts";

/** What the server asks the snapshot worker. `now` comes with each request, so one clock decides what is old. */
export const requestSchema = z.discriminatedUnion("ask", [
  /** Which projects are there, and did anything change that a snapshot is built from? */
  z.object({ ask: z.literal("scan"), now: countSchema }),
  /** Build one project. `fresh` asks Git again even when nothing seems to have changed. `known` names the texts to leave out. */
  z.object({ ask: z.literal("project"), now: countSchema, id: hashSchema, fresh: z.boolean(), known: z.array(z.string()) }),
]);
export type Request = z.infer<typeof requestSchema>;

export const scanSchema = z.object({
  projects: z.array(z.object({ id: hashSchema, name: z.string(), fingerprint: z.string() })),
  quota: quotaSectionSchema,
  /** Folders whose changes hint that a project changed. They stay inside the server. */
  watch: z.array(z.string()),
});
export type Scan = z.infer<typeof scanSchema>;

/** When a running task last reported. */
export const reportSchema = z.object({ taskId: z.string(), attemptId: z.string(), at: countSchema });
export type Report = z.infer<typeof reportSchema>;

export const builtProjectSchema = z.object({
  section: projectSectionSchema,
  reports: z.array(reportSchema),
  contents: z.array(planContentSchema),
  pools: z.array(quotaPoolSchema),
});
export type BuiltProject = z.infer<typeof builtProjectSchema>;

/** What the worker sends: that it started, then one answer to each request. */
export const messageSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("ready"), build: z.string() }),
  z.object({ type: z.literal("answer"), number: countSchema, answer: z.unknown() }),
  z.object({ type: z.literal("failed"), number: countSchema }),
]);
export type Message = z.infer<typeof messageSchema>;

export const questionSchema = z.object({ number: countSchema, request: requestSchema });
/** What the worker is started with. Without it, the worker only says that it started. */
export const workerDataSchema = z.object({ home: z.string() });
