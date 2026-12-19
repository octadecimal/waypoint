import { z } from "zod";

import { planSliceSchema, planStateSchema, planVersionSchema } from "./plan.ts";
import { countSchema, hashSchema, planNameSchema, sliceRefSchema, timeSchema, tokenSchema } from "./values.ts";

const time = timeSchema.nullable();
const line = z.string().nullable();

export const taskStateSchema = z.enum(["reserved", "pending", "started", "completed", "cancelled", "failed"]);

/** One assignment of an agent, or one session that Upshot only observed. */
export const taskSchema = z.object({
  id: tokenSchema,
  title: z.string(),
  role: z.enum(["Planning", "Implementation", "Review", "Session"]),
  /** Where a session was observed. */
  source: z.enum(["t3", "claude-hook", "antigravity-hook", "codex-hook"]).nullable(),
  sliceRef: sliceRefSchema.nullable(),
  state: taskStateSchema,
  /** Whether the state is one of the first three. A task runs now only when its evidence is also current. */
  active: z.boolean(),
  evidence: z.enum(["current", "stale", "unverified"]),
  reportedAt: time,
  /** What the task last said about its progress, and when. */
  note: line,
  noteAt: time,
  /** Set when a running task has been silent for much longer than usual: the time of its last report. */
  quietSince: time,
  startedAt: time,
  endedAt: time,
  prOpenedAt: time,
  ciGreenAt: time,
  harness: line,
  model: line,
  subscription: line,
  rationale: line,
  learning: z.object({ summary: z.string(), detail: line }).nullable(),
  poolIds: z.array(z.string()),
});
export type Task = z.infer<typeof taskSchema>;

export const sliceSchema = z.object({
  ...planSliceSchema.shape,
  plan: planNameSchema,
  summary: z.string(),
  dependsOn: z.array(z.object({ text: z.string(), resolved: z.boolean(), target: sliceRefSchema.nullable() })),
  url: z.url().nullable(),
  prs: z.array(z.object({ number: countSchema, url: z.url().nullable() })),
  ready: z.boolean(),
  authorizedAt: time,
  startedAt: time,
  mergedAt: time,
  mergePr: countSchema.nullable(),
});
export type Slice = z.infer<typeof sliceSchema>;

export const planSchema = z.object({
  name: planNameSchema,
  title: z.string(),
  state: planStateSchema.nullable(),
  startedAt: time,
  completedAt: time,
});

/** Columns of slices by depth, with the links between them. `cycles` lists slices that wait on each other. */
export const graphSchema = z.object({
  columns: z.array(z.array(sliceRefSchema)),
  independent: z.array(sliceRefSchema),
  edges: z.array(z.object({ from: sliceRefSchema, to: sliceRefSchema, resolved: z.boolean() })),
  cycles: z.array(z.array(sliceRefSchema)),
});

export const milestoneSchema = z.object({
  kind: z.enum(["pr-opened", "ci-green", "pr-merged", "plan-finished"]),
  at: timeSchema,
  plan: planNameSchema.nullable(),
  sliceRef: sliceRefSchema.nullable(),
  prNumber: countSchema.nullable(),
  label: z.string(),
});

export const worktreeSchema = z.object({
  id: hashSchema,
  /** The last part of the worktree's folder name. */
  label: z.string(),
  branch: line,
  head: line,
  detached: z.boolean(),
  locked: z.boolean(),
  prunable: z.boolean(),
  dirty: z.boolean().nullable(),
  ahead: countSchema.nullable(),
  behind: countSchema.nullable(),
});

const coverage = z.enum(["available", "partial", "stale", "unavailable"]);
export const sourcesSchema = z.object({
  plans: coverage,
  assignments: coverage,
  worktrees: coverage,
  assignmentsObservedAt: time,
  /** The branch that the plans came from when the checkout was behind it, or that the checkout is behind. */
  plansRef: line,
  plansBehindRef: line,
  plansCheckoutBehind: countSchema.nullable(),
  worktreesTotal: countSchema.nullable(),
});

export const activeCountSchema = z.object({ coverage: z.enum(["complete", "incomplete"]), verified: countSchema });
export const progressSchema = z.object({ completed: countSchema, total: countSchema, inProgress: countSchema });

const identity = { id: hashSchema, name: z.string() };
/** The section `project:<id>`. A project whose data could not be read says why and holds nothing else. */
export const projectSectionSchema = z.discriminatedUnion("state", [
  z.object({
    ...identity,
    state: z.literal("available"),
    progress: progressSchema.nullable(),
    activeCount: activeCountSchema,
    decision: z.object({ title: z.string(), detail: line, checklist: z.array(z.string()) }).nullable(),
    sources: sourcesSchema,
    plans: z.array(planSchema),
    /** Every version of every plan. The default branch's come first. */
    planVersions: z.array(planVersionSchema),
    slices: z.array(sliceSchema),
    /** What the plan check reports. */
    problems: z.array(z.string()),
    graph: graphSchema,
    tasks: z.array(taskSchema),
    milestones: z.array(milestoneSchema),
    worktrees: z.array(worktreeSchema),
    poolIds: z.array(z.string()),
  }),
  z.object({ ...identity, state: z.literal("unavailable"), reason: z.enum(["invalid-data", "no-answer"]) }),
]);
export type ProjectSection = z.infer<typeof projectSectionSchema>;
export type AvailableProject = Extract<ProjectSection, { state: "available" }>;

/** The section `overview`. It lists every registered project, so a project that is not in it is gone. */
export const overviewSectionSchema = z.object({
  projects: z.array(z.object({
    ...identity,
    state: z.enum(["available", "unavailable"]),
    progress: progressSchema.nullable(),
    activeCount: activeCountSchema,
  })),
  activeCount: activeCountSchema,
});
export type OverviewSection = z.infer<typeof overviewSectionSchema>;

/** The overview follows from the projects, so that the two never disagree. */
export function overviewOf(projects: readonly ProjectSection[]): OverviewSection {
  const rows = projects.map((project) => project.state === "available"
    ? { id: project.id, name: project.name, state: project.state, progress: project.progress, activeCount: project.activeCount }
    : { id: project.id, name: project.name, state: project.state, progress: null, activeCount: { coverage: "incomplete" as const, verified: 0 } });
  return {
    projects: rows,
    activeCount: {
      coverage: rows.length > 0 && rows.every((row) => row.activeCount.coverage === "complete") ? "complete" : "incomplete",
      verified: rows.reduce((sum, row) => sum + row.activeCount.verified, 0),
    },
  };
}
