import { z } from "zod";

import { inboxSectionSchema } from "./inbox.ts";
import { overviewSectionSchema, projectSectionSchema } from "./project.ts";
import { quotaSectionSchema } from "./quota.ts";
import { devicesSectionSchema, serverSectionSchema } from "./server.ts";
import { timeSchema } from "./values.ts";

const envelope = {
  /** Rises by one with each change in one run of the server, so a gap means that the client missed one. */
  revision: z.int().positive(),
  changedAt: timeSchema,
  /** Set while newer data cannot be read: since when, and why. `data` is then the last good data. */
  stale: z.object({ since: timeSchema, reason: z.enum(["timeout", "crash", "error"]) }).nullable(),
};

/** One named part of the dashboard's state. It is always sent whole. */
export const sectionSchema = z.union([
  z.object({ ...envelope, name: z.templateLiteral(["project:", z.string().regex(/^[0-9a-f]{64}$/)]), data: projectSectionSchema }),
  z.object({ ...envelope, name: z.literal("overview"), data: overviewSectionSchema }),
  z.object({ ...envelope, name: z.literal("quota"), data: quotaSectionSchema }),
  z.object({ ...envelope, name: z.literal("inbox"), data: inboxSectionSchema }),
  z.object({ ...envelope, name: z.literal("devices"), data: devicesSectionSchema }),
  z.object({ ...envelope, name: z.literal("server"), data: serverSectionSchema }),
]);
export type Section = z.infer<typeof sectionSchema>;
export type SectionName = Section["name"];
export type Stale = Section["stale"];
/** A section's name with its data, before the server gives it a revision. */
export type SectionContent = Section extends infer One ? One extends Section ? Pick<One, "name" | "data"> : never : never;

export type Audience = "pc" | "phone";

/** Whether a session of this kind may see a section. */
export function maySee(audience: Audience, name: SectionName): boolean {
  return audience === "pc" || name !== "devices";
}

/**
 * What `GET /api/events` sends. Each connection gets `hello`, every section it may see, then `ready`. There is
 * no replay: after a new `runId`, or a revision that skips, the client starts over from the full set.
 */
export const streamEventSchema = z.discriminatedUnion("event", [
  z.object({ event: z.literal("hello"), runId: z.uuid() }),
  z.object({ event: z.literal("section"), section: sectionSchema }),
  z.object({ event: z.literal("ready") }),
  z.object({ event: z.literal("heartbeat") }),
]);
export type StreamEvent = z.infer<typeof streamEventSchema>;
