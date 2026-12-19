import { z } from "zod";

import { type PlanContent, planContentSchema } from "../../shared/plan.ts";
import { buildDashboardSnapshot, readObservations, readPersistedCapacity } from "../library/index.ts";
import { loadedPlansSchema, readVersions, type WorktreeFolder, worktreeFolderSchema } from "../plans/index.ts";
import type { BuiltProject, Request, Scan } from "../protocol/index.ts";
import { inspectInputs } from "./inputs.ts";
import { projectOf, quotaOf } from "./projection.ts";
import { readRegistrations, type Registration, storeFolder } from "./registrations.ts";

/** The 3.x snapshot names the plugin that built it. The new dashboard has its own build record, so nothing is named here. */
const BUILD_INFO = { upshotVersion: null, buildHash: null };

/** Answers one request from files under `home`. It runs in the worker, because the 3.x libraries wait for Git. */
export function answer(home: string, request: Request): Scan | BuiltProject {
  if (request.ask === "scan") return scan(home, request.now);
  const registration = readRegistrations(home).find(({ id }) => id === request.id);
  if (registration === undefined) throw new Error("The project is no longer registered.");
  return readProject({ home, registration, now: request.now, fresh: request.fresh, known: request.known });
}

export function scan(home: string, now: number): Scan {
  const store = storeFolder(home);
  const registrations = readRegistrations(home);
  const inputs = registrations.map((registration) => inspectInputs(home, registration));
  return {
    projects: registrations.map(({ id, name, path }, index) => ({
      id, name, fingerprint: JSON.stringify([name, path, inputs[index]?.git, inputs[index]?.reports]),
    })),
    quota: quotaOf(buildDashboardSnapshot([], capacityEvidence(store, now), undefined, now, { buildInfo: BUILD_INFO })),
    watch: [store, ...["projects", "capacity", "observations"].map((name) => `${store}/${name}`), ...inputs.flatMap(({ folders }) => folders)],
  };
}

interface Evidence {
  version: 1;
  projects: unknown[];
  capacity?: unknown;
  workspacePoolIds?: string[];
}

function capacityEvidence(store: string, now: number): Evidence {
  try {
    const capacity: unknown = readPersistedCapacity(store, now);
    if (capacity === null) return { version: 1, projects: [] };
    const { pools } = z.object({ pools: z.array(z.object({ id: z.string() })) }).parse(capacity);
    return { version: 1, projects: [], capacity, workspacePoolIds: pools.map(({ id }) => id) };
  } catch {
    return { version: 1, projects: [] };
  }
}

/** What Git said about a project the last time it was asked. Reports change far more often than plans do. */
interface GitFacts {
  inputs: string;
  parts: Map<string, unknown>;
  plans: unknown;
  worktrees: WorktreeFolder[];
  /** The plan texts of the last answer. */
  contents: Map<string, PlanContent>;
}
const remembered = new Map<string, GitFacts>();

export interface ProjectRequest {
  home: string;
  registration: Registration;
  now: number;
  fresh: boolean;
  known: readonly string[];
}

/** Builds one project. Data that does not fit the contracts makes this project unavailable, and no other. */
export function readProject(request: ProjectRequest): BuiltProject {
  const { id, name, path } = request.registration;
  try {
    if (path === null) throw new Error("The registration cannot be read.");
    return buildProject(request, path);
  } catch {
    return { section: { id, name, state: "unavailable", reason: "invalid-data" }, reports: [], contents: [], pools: [] };
  }
}

function buildProject({ home, registration, now, fresh, known }: ProjectRequest, path: string): BuiltProject {
  const { id, name } = registration;
  const entry = { id, name, path };
  const inputs = inspectInputs(home, registration).git;
  const before = remembered.get(id);
  const facts = !fresh && before?.inputs === inputs ? before : { inputs, parts: new Map<string, unknown>(), plans: null, worktrees: [], contents: new Map<string, PlanContent>() };
  const store = storeFolder(home);
  const { projects } = z.object({ projects: z.array(z.unknown()) }).parse(readObservations(store, [entry], now));
  const snapshot: unknown = buildDashboardSnapshot([entry], { ...capacityEvidence(store, now), workspacePoolIds: [], projects }, id, now, {
    buildInfo: BUILD_INFO,
    taskDetails: true,
    onPlans: (plans: unknown) => { facts.plans = plans; },
    onWorktree: (worktree: unknown) => { facts.worktrees.push(worktreeFolderSchema.parse(worktree)); },
    remember: (part: string, read: () => unknown) => {
      if (!facts.parts.has(part)) facts.parts.set(part, read());
      // The builder writes into what it gets, so each snapshot has its own copy.
      return structuredClone(facts.parts.get(part));
    },
  });
  const sent = before?.contents;
  const { versions, contents } = readVersions(loadedPlansSchema.nullable().parse(facts.plans), facts.worktrees);
  const folders = [path, home, ...facts.worktrees.map((worktree) => worktree.path)];
  const { section, reports, pools } = projectOf(snapshot, { id, name, planVersions: versions, folders });
  facts.contents = contents;
  remembered.set(id, facts);
  return {
    section,
    reports,
    // The planning index also decides what a text means, so a known text is sent again when it was read again.
    contents: [...contents].filter(([key, content]) => !known.includes(key) || sent?.get(key) !== content).map(([, content]) => planContentSchema.parse(content)),
    pools,
  };
}
