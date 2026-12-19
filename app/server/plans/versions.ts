import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { z } from "zod";

import type { PlanContent, PlanSource, PlanVersion } from "../../shared/plan.ts";
import { hashSchema, planNameSchema } from "../../shared/values.ts";
import { runGitText, safePlanSource } from "../library/index.ts";
import { hashOf, normalText, type PlanFile, readPlan } from "./blocks.ts";

/** A linked worktree of the same repository, as the worktree inventory found and checked it. */
export const worktreeFolderSchema = z.object({
  id: hashSchema,
  branch: z.string().nullable(),
  path: z.string(),
  headOid: z.string().nullable(),
  defaultOid: z.string().nullable(),
  ahead: z.number().nullable(),
  dirty: z.boolean().nullable(),
  filterArgs: z.array(z.string()),
});
export type WorktreeFolder = z.infer<typeof worktreeFolderSchema>;

export const loadedPlansSchema = z.object({ indexText: z.string(), plans: z.array(z.object({ name: planNameSchema, text: z.string() })) });
export type LoadedPlans = z.infer<typeof loadedPlansSchema>;

export interface VersionedPlans {
  versions: PlanVersion[];
  contents: Map<string, PlanContent>;
}

const PLANS = "docs/plans/";
const LONGEST_PLAN = 1024 * 1024;
const TIMEOUT = { timeout: 3_000 };
/** The newest commits of the default branch that are searched for a change that a branch also has. */
const COMMITS = "500";

/**
 * Every version of every plan, with its text as blocks: the project's own, then those that a linked worktree
 * changed. A version is listed once, under the first place that has its text.
 */
export function readVersions(own: LoadedPlans | null, worktrees: readonly WorktreeFolder[]): VersionedPlans {
  const found: VersionedPlans = { versions: [], contents: new Map() };
  const listed = new Set<string>();
  const add = (file: PlanFile, indexText: string, source: PlanSource) => {
    const text = normalText(file.text);
    const key = contentKey(file.name, text);
    if (text.length > LONGEST_PLAN || listed.has(key)) return;
    listed.add(key);
    const content = readOnce(key, file, indexText);
    found.contents.set(key, content);
    found.versions.push({ plan: file.name, source, title: content.title, state: content.state, hash: content.hash });
  };
  for (const file of own?.plans ?? []) add(file, own?.indexText ?? "", { kind: "default" });

  const changed = worktrees.flatMap((worktree) => {
    const plans = changedPlans(worktree);
    return plans.files.map((file) => ({ file, indexText: plans.indexText, source: { kind: "worktree" as const, id: worktree.id, branch: worktree.branch } }));
  });
  const order = (one: (typeof changed)[number]) => [one.file.name, one.source.branch ?? "", one.source.id].join("\0");
  changed.sort((a, b) => order(a) < order(b) ? -1 : 1);
  for (const { file, indexText, source } of changed) add(file, indexText, source);
  return found;
}

/** Names one text of one plan. Both matter, because a slice's reference holds the plan's name. */
export function contentKey(plan: string, text: string): string {
  return versionKey({ plan, hash: hashOf(text) });
}

export function versionKey({ plan, hash }: Pick<PlanVersion, "plan" | "hash">): string {
  return `${hash} ${plan}`;
}

const contents = new Map<string, PlanContent>();

function readOnce(key: string, file: PlanFile, indexText: string): PlanContent {
  // The index decides which fields a slice may have, so it is part of what was read.
  const read = `${key} ${hashOf(indexText)}`;
  const content = contents.get(read) ?? readPlan(file, indexText);
  contents.delete(read);
  contents.set(read, content);
  for (const oldest of contents.keys()) {
    if (contents.size <= 500) break;
    contents.delete(oldest);
  }
  return content;
}

/** The plans that a worktree's branch, or its uncommitted files, changed since the branch left the default branch. */
function changedPlans(worktree: WorktreeFolder): { indexText: string; files: PlanFile[] } {
  const none = { indexText: "", files: [] };
  const { path, headOid, defaultOid, ahead, dirty, filterArgs } = worktree;
  if (headOid === null || defaultOid === null || (ahead === 0 && dirty === false)) return none;
  try {
    const safe = ["-c", "diff.external=", ...filterArgs];
    const committed = ahead === 0 ? [] : list(runGitText(
      path, ["diff", "--name-only", "--no-renames", "--no-ext-diff", "--no-textconv", "-z", `${defaultOid}...${headOid}`, "--", PLANS], safe, TIMEOUT,
    ));
    const uncommitted = dirty === false ? [] : list(runGitText(
      path, ["status", "--porcelain", "--no-renames", "--untracked-files=all", "-z", "--", PLANS], safe, TIMEOUT,
    )).map((entry) => entry.slice(3));
    const names = new Set([...committed, ...uncommitted].flatMap((file) => {
      const name = file.startsWith(PLANS) ? file.slice(PLANS.length) : "";
      return planNameSchema.safeParse(name).success ? [name] : [];
    }));
    if (names.size === 0 || !safePlanSource(path)) return none;

    const merged = mergedTexts(worktree, safe);
    const files = [...names].flatMap((name) => {
      const text = readIfPresent(join(path, PLANS, name));
      return text === null || merged.has(blobId(normalText(text), headOid.length)) ? [] : [{ name, text }];
    });
    return { indexText: readFileSync(join(path, "docs", "plans.md"), "utf8"), files };
  } catch {
    // A worktree that cannot be read now adds nothing. The next look may read it.
    return none;
  }
}

/** The texts that plans got on the default branch after the worktree's branch left it. A squash merge puts the branch's own text here. */
function mergedTexts({ path, headOid, defaultOid }: WorktreeFolder, safe: string[]): Set<string> {
  const log = runGitText(path, [
    "log", "--format=", "--raw", "--no-abbrev", "--no-renames", "--no-ext-diff", `--max-count=${COMMITS}`, `${String(headOid)}..${String(defaultOid)}`, "--", PLANS,
  ], safe, TIMEOUT);
  return new Set(Array.from(String(log).matchAll(/^:\d+ \d+ [0-9a-f]+ ([0-9a-f]+) /gm), ([, id = ""]) => id));
}

function blobId(text: string, length: number): string {
  return createHash(length === 40 ? "sha1" : "sha256").update(`blob ${String(Buffer.byteLength(text))}\0${text}`).digest("hex");
}

function list(output: unknown): string[] {
  return String(output).split("\0").filter((entry) => entry !== "");
}

function readIfPresent(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}
