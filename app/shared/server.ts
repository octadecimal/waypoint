import { z } from "zod";

import { hashSchema, lineSchema, timeSchema } from "./values.ts";

/** The section `server`: which run of which build answers. */
export const serverSectionSchema = z.object({
  runId: z.uuid(),
  version: z.string().min(1),
  build: z.string().regex(/^[0-9a-f]{12}$/),
  ready: z.boolean(),
  startedAt: timeSchema,
});
export type ServerSection = z.infer<typeof serverSectionSchema>;

/** The section `devices`, which only the PC sees. */
export const devicesSectionSchema = z.object({
  devices: z.array(z.object({
    id: hashSchema,
    name: lineSchema(60),
    kind: z.enum(["phone", "tablet", "computer"]),
    pairedAt: timeSchema,
    seenAt: timeSchema.nullable(),
  })),
});
export type DevicesSection = z.infer<typeof devicesSectionSchema>;
