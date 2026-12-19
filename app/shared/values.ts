import { z } from "zod";

/** A moment, as a UTC date and time. */
export const timeSchema = z.iso.datetime();
export const countSchema = z.int().nonnegative();
/** A SHA-256 hash: a project's ID, a worktree's ID, or the hash of a text. */
export const hashSchema = z.string().regex(/^[0-9a-f]{64}$/);
/** The name of a plan's file in `docs/plans/`. */
export const planNameSchema = z.string().max(200).regex(/^[^\\/\p{Cc}]+\.md$/u);
/** `<plan>/<id>`, as the plan tools write it. */
export const sliceRefSchema = z.string().max(300).regex(/^[^\s\\/]+\/[^\s\\/]+$/);
/** An identifier that another program chose, such as a task's. */
export const tokenSchema = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/);
export const providerSchema = z.enum(["claude", "codex", "antigravity", "other"]);

/** One line that a person or an agent wrote. */
export function lineSchema(longest: number) {
  return z.string().trim().min(1).max(longest).regex(/^\P{Cc}*$/u);
}

/** Text of several lines that a person or an agent wrote. Tabs and line breaks are its only control characters. */
export function textSchema(longest: number) {
  return z.string().trim().min(1).max(longest).regex(/^(?:\P{Cc}|[\t\n\r])*$/u);
}
