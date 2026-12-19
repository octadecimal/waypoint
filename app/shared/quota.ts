import { z } from "zod";

import { providerSchema, timeSchema } from "./values.ts";

/** What is left of one limit. `remaining` is null when nothing is known, which is not the same as zero. */
export const quotaWindowSchema = z.object({
  window: z.string().nullable(),
  remaining: z.number().nullable(),
  reserved: z.number().nullable(),
  available: z.number().nullable(),
  unit: z.string().nullable(),
  observedAt: timeSchema.nullable(),
  resetAt: timeSchema.nullable(),
  stale: z.boolean(),
});

/** One allowance that a provider counts by itself. Each of its windows must have something left. */
export const quotaPoolSchema = z.object({
  id: z.string(),
  provider: providerSchema,
  name: z.string().nullable(),
  subscription: z.string().nullable(),
  windows: z.array(quotaWindowSchema),
});
export type QuotaPool = z.infer<typeof quotaPoolSchema>;

/** The section `quota`. */
export const quotaSectionSchema = z.object({
  coverage: z.enum(["available", "partial", "unavailable"]),
  pools: z.array(quotaPoolSchema),
});
export type QuotaSection = z.infer<typeof quotaSectionSchema>;
