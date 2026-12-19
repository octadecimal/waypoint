import { z } from "zod";

import { type AvailableProject, graphSchema, milestoneSchema, planSchema, projectSectionSchema, sliceSchema, sourcesSchema, taskSchema, worktreeSchema } from "../../shared/project.ts";
import { type QuotaPool, quotaPoolSchema, type QuotaSection, quotaSectionSchema, quotaWindowSchema } from "../../shared/quota.ts";
import type { Report } from "../protocol/index.ts";
import type { PlanVersion } from "../../shared/plan.ts";

/*
 * The 3.x snapshot leaves a field out where a contract says null, and some fields have another name there.
 * Every contract object below is made field by field, so a field that the contracts lack never gets further.
 */

type Fields = Readonly<Record<string, unknown>>;
const fieldsSchema = z.record(z.string(), z.unknown());
const rowsSchema = z.array(fieldsSchema);

/** Takes only the contract's fields and gives each missing one its empty value. */
function pick<Shape extends z.ZodRawShape>(schema: z.ZodObject<Shape>, fields: Fields): z.infer<z.ZodObject<Shape>> {
  return schema.parse(Object.fromEntries(Object.keys(schema.shape).map((name) => [name, fields[name] ?? null])));
}

const snapshotSchema = z.object({
  projects: z.tuple([z.object({
    tasks: rowsSchema,
    progress: z.unknown(),
    activeCount: z.unknown(),
    decision: fieldsSchema.optional(),
    sources: fieldsSchema,
    slices: z.object({ plans: rowsSchema, slices: rowsSchema, problems: z.unknown(), graph: z.unknown() }).nullable(),
    milestones: rowsSchema,
    worktrees: rowsSchema,
    poolIds: z.array(z.string()),
  })]),
  pools: rowsSchema,
});

export interface Projection {
  section: AvailableProject;
  reports: Report[];
  pools: QuotaPool[];
}

export interface ProjectFacts {
  id: string;
  name: string;
  planVersions: readonly PlanVersion[];
  /** The folders whose paths must not leave the server in something an agent wrote. */
  folders: readonly string[];
}

/** Turns a 3.x snapshot of one project into its section. It throws when the snapshot does not fit the contracts. */
export function projectOf(snapshot: unknown, { id, name, planVersions, folders }: ProjectFacts): Projection {
  const { projects: [project], pools } = snapshotSchema.parse(snapshot);
  const clean = pathRemover(folders);
  const groups = new Map(pools.map((pool) => [pool["id"], z.string().parse(pool["groupId"])]));
  const poolIds = (ids: readonly string[]) => [...new Set(ids.map((pool) => groups.get(pool) ?? pool))];

  const tasks = project.tasks.map((task) => pick(taskSchema, {
    ...clean(task, "title", "subscription", "rationale", "note"),
    learning: task["learning"] === undefined ? null : filled(clean(fieldsSchema.parse(task["learning"]), "summary", "detail"), "detail"),
    state: task["status"],
    evidence: task["activityEvidence"],
    reportedAt: task["assignmentObservedAt"],
    poolIds: poolIds(z.array(z.string()).parse(task["poolIds"])),
  }));
  const decision = project.decision === undefined ? null : filled(clean(project.decision, "title", "detail"), "detail");
  const section = projectSectionSchema.parse({
    id,
    name,
    state: "available",
    progress: project.progress ?? null,
    activeCount: project.activeCount,
    decision,
    sources: pick(sourcesSchema, project.sources),
    plans: project.slices?.plans.map((plan) => pick(planSchema, plan)) ?? [],
    planVersions,
    slices: project.slices?.slices.map((slice) => pick(sliceSchema, { ...slice, url: slice["planUrl"] })) ?? [],
    problems: project.slices?.problems ?? [],
    graph: project.slices === null ? { columns: [], independent: [], edges: [], cycles: [] } : graphSchema.parse(project.slices.graph),
    tasks,
    milestones: project.milestones.map((milestone) => pick(milestoneSchema, clean(milestone, "label"))),
    worktrees: project.worktrees.map((worktree) => pick(worktreeSchema, worktree)),
    poolIds: poolIds(project.poolIds),
  });
  if (section.state !== "available") throw new Error("A project that was built is available.");
  return { section, reports: reportsOf(project.tasks), pools: poolsOf(pools) };
}

function filled(fields: Fields, ...names: string[]): Fields {
  return { ...Object.fromEntries(names.map((name) => [name, null])), ...Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) };
}

function reportsOf(tasks: readonly Fields[]): Report[] {
  const reportSchema = z.object({ id: z.string(), attemptId: z.string(), active: z.literal(true), assignmentObservedAt: z.iso.datetime() });
  return tasks.flatMap((task) => {
    const { data } = reportSchema.safeParse(task);
    return data === undefined ? [] : [{ taskId: data.id, attemptId: data.attemptId, at: Date.parse(data.assignmentObservedAt) }];
  });
}

/** Joins the 3.x list, which has one row for each window, into one pool for each allowance. */
function poolsOf(rows: readonly Fields[]): QuotaPool[] {
  const pools = new Map<string, QuotaPool>();
  for (const row of rows) {
    const pool = pick(quotaPoolSchema, { ...row, id: row["groupId"], windows: [] });
    const known = pools.get(pool.id) ?? pool;
    pools.set(pool.id, known);
    known.windows.push(pick(quotaWindowSchema, { ...row, stale: row["stale"] === true }));
  }
  return [...pools.values()].sort((a, b) => a.id < b.id ? -1 : 1);
}

/** The quota section of a 3.x snapshot that holds no project. */
export function quotaOf(snapshot: unknown): QuotaSection {
  const { pools, capacitySource } = z.object({ pools: rowsSchema, capacitySource: z.unknown() }).parse(snapshot);
  return quotaSectionSchema.parse({ coverage: capacitySource, pools: poolsOf(pools) });
}

/**
 * Takes paths on this computer out of text that an agent wrote: those of the known folders, then anything that
 * starts like one.
 */
function pathRemover(folders: readonly string[]): (fields: Fields, ...names: string[]) => Fields {
  const known = folders.flatMap((folder) => [folder, folder.replaceAll("\\", "/")]).sort((a, b) => b.length - a.length)
    .map((folder) => folder.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&"));
  const any = String.raw`(?<![\p{L}\p{N}])[A-Za-z]:[\\/]|\\\\|(?<![\p{L}\p{N}:/.~])/(?:home|Users|root|tmp|var|private|mnt|opt|etc|usr)/`;
  const pattern = new RegExp(`(?:${[...known, any].join("|")})[^\\s"'<>|\`]*`, "giu");
  return (fields, ...names) => ({
    ...fields,
    ...Object.fromEntries(names.flatMap((name) => {
      const value = fields[name];
      return typeof value === "string" ? [[name, value.replace(pattern, "[path]")]] : [];
    })),
  });
}
