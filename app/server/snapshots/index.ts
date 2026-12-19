import type { PlanContent, PlanDocument, PlanSource } from "../../shared/plan.ts";
import { type AvailableProject, overviewOf, type ProjectSection } from "../../shared/project.ts";
import type { QuotaPool, QuotaSection } from "../../shared/quota.ts";
import type { SectionName } from "../../shared/sections.ts";
import type { ActivityLog } from "../activity/index.ts";
import { versionKey } from "../plans/index.ts";
import type { Report, Scan } from "../protocol/index.ts";
import type { SectionStore } from "../sections/index.ts";
import { NoAnswer, type NoAnswerReason, SnapshotClient } from "./client.ts";
import { type FolderWatcher, watchFolders } from "./watcher.ts";

export type { FolderWatcher } from "./watcher.ts";

const CHECK_MS = 5_000;
const REBUILD_MS = 60_000;
/** Long enough to take in a burst of file events, and too short to notice. */
const BURST_MS = 100;

/** What the server holds about a project beside its section. */
interface Held {
  fingerprint: string;
  contents: Map<string, PlanContent>;
  pools: QuotaPool[];
}

export interface SnapshotOptions {
  home: string;
  /** The built worker, or its source in a test. */
  workerFile: string;
  sections: SectionStore;
  activity: ActivityLog;
  now: () => number;
  watchFolders?: ((changed: () => void) => FolderWatcher) | undefined;
}

/**
 * Keeps the sections of the projects and of quota up to date. A file event is only a hint to look now: each
 * check finds what no event reported, and each rebuild finds what a check cannot see.
 */
export class Snapshots {
  readonly #options: SnapshotOptions;
  readonly #client: SnapshotClient;
  readonly #watcher: FolderWatcher;
  readonly #check: NodeJS.Timeout;
  readonly #projects = new Map<string, Held>();
  #burst: NodeJS.Timeout | null = null;
  #running: Promise<void> = Promise.resolve();
  /** The run that has not started yet. Every wish until then joins it. */
  #next: Promise<void> | null = null;
  #rebuildWanted = true;
  #rebuiltAt = 0;
  #closed = false;

  constructor(options: SnapshotOptions) {
    this.#options = options;
    this.#client = new SnapshotClient(options.workerFile, options.home);
    this.#watcher = (options.watchFolders ?? watchFolders)(() => {
      this.#burst ??= setTimeout(() => {
        this.#burst = null;
        void this.#look();
      }, BURST_MS).unref();
    });
    this.#check = setInterval(() => { void this.#look(); }, CHECK_MS).unref();
  }

  /** Builds everything again, and resolves when the sections have it. */
  refresh(): Promise<void> {
    this.#rebuildWanted = true;
    return this.#look();
  }

  /** The whole text of one version of a plan, or null when there is no such version. */
  plan(projectId: string, plan: string, source: PlanSource): PlanDocument | null {
    const section = this.#section(projectId);
    if (section?.state !== "available") return null;
    const version = section.planVersions.find((one) => one.plan === plan && sameSource(one.source, source));
    const content = version === undefined ? undefined : this.#projects.get(projectId)?.contents.get(versionKey(version));
    return version === undefined || content === undefined ? null : { ...content, projectId, source: version.source };
  }

  async close(): Promise<void> {
    this.#closed = true;
    clearInterval(this.#check);
    if (this.#burst !== null) clearTimeout(this.#burst);
    this.#watcher.close();
    await this.#client.close();
    await this.#running;
  }

  #look(): Promise<void> {
    this.#next ??= this.#running.then(() => {
      this.#next = null;
      this.#running = this.#run();
      return this.#running;
    });
    return this.#next;
  }

  async #run(): Promise<void> {
    if (this.#isClosed()) return;
    const { sections, activity, now } = this.#options;
    const at = now();
    const rebuild = this.#rebuildWanted || Math.abs(at - this.#rebuiltAt) >= REBUILD_MS;
    let scan: Scan;
    try {
      scan = await this.#client.scan(at);
    } catch (error) {
      if (!this.#isClosed()) for (const name of this.#names()) sections.markStale(name, reasonOf(error));
      return;
    }
    if (rebuild) {
      this.#rebuildWanted = false;
      this.#rebuiltAt = at;
    }
    this.#watcher.follow(scan.watch);
    this.#forgetOthers(scan);
    attempt(() => { activity.keepOnly(scan.projects.map(({ id }) => id)); });
    this.#publishOverview(scan);
    this.#publishQuota(scan.quota);
    for (const { id, name, fingerprint } of scan.projects) {
      const held = this.#projects.get(id) ?? { fingerprint: "", contents: new Map<string, PlanContent>(), pools: [] };
      if (!rebuild && held.fingerprint === fingerprint) continue;
      this.#projects.set(id, held);
      // It counts as built even when that fails, so that a project that cannot be built is not tried at every check.
      held.fingerprint = fingerprint;
      await this.#build({ id, name, held, at, fresh: rebuild });
      if (this.#isClosed()) return;
      this.#publishOverview(scan);
      this.#publishQuota(scan.quota);
    }
  }

  async #build({ id, name, held, at, fresh }: { id: string; name: string; held: Held; at: number; fresh: boolean }): Promise<void> {
    const { sections } = this.#options;
    try {
      const built = await this.#client.project({ now: at, id, fresh, known: [...held.contents.keys()] });
      const section = built.section.state === "available" ? this.#withQuietTasks(built.section, built.reports, at) : built.section;
      for (const content of built.contents) held.contents.set(versionKey(content), content);
      const versions = new Set(section.state === "available" ? section.planVersions.map(versionKey) : []);
      for (const key of held.contents.keys()) if (!versions.has(key)) held.contents.delete(key);
      held.pools = built.pools;
      sections.set({ name: `project:${id}`, data: section });
    } catch (error) {
      if (this.#isClosed()) return;
      if (this.#section(id)?.state === "available") sections.markStale(`project:${id}`, reasonOf(error));
      else sections.set({ name: `project:${id}`, data: { id, name, state: "unavailable", reason: "no-answer" } });
    }
  }

  #withQuietTasks(section: AvailableProject, reports: readonly Report[], at: number): AvailableProject {
    const { activity } = this.#options;
    let quiet = new Map<string, number>();
    attempt(() => {
      activity.record(section.id, reports);
      quiet = activity.quietTasks(section.id, at);
    });
    return {
      ...section,
      tasks: section.tasks.map((task) => {
        const since = task.active && task.evidence === "current" ? quiet.get(task.id) : undefined;
        return since === undefined ? task : { ...task, quietSince: new Date(since).toISOString() };
      }),
    };
  }

  #forgetOthers(scan: Scan): void {
    const registered = new Set(scan.projects.map(({ id }) => id));
    for (const id of this.#projects.keys()) {
      if (registered.has(id)) continue;
      this.#projects.delete(id);
      this.#options.sections.remove(`project:${id}`);
    }
  }

  /** The overview names every registered project, so it waits until each of them has a section. */
  #publishOverview(scan: Scan): void {
    const projects = scan.projects.flatMap(({ id }) => this.#section(id) ?? []);
    if (projects.length === scan.projects.length) this.#options.sections.set({ name: "overview", data: overviewOf(projects) });
  }

  /** The readings, with the allowances that only a task names. */
  #publishQuota({ coverage, pools }: QuotaSection): void {
    const all = new Map([...this.#projects.values()].flatMap((held) => held.pools).map((pool) => [pool.id, pool]));
    for (const pool of pools) all.set(pool.id, pool);
    this.#options.sections.set({ name: "quota", data: { coverage, pools: [...all.values()].sort((a, b) => a.id < b.id ? -1 : 1) } });
  }

  #section(id: string): ProjectSection | undefined {
    const section = this.#options.sections.get(`project:${id}`);
    return section !== undefined && "state" in section.data ? section.data : undefined;
  }

  /** It may close while a run waits for the worker. */
  #isClosed(): boolean {
    return this.#closed;
  }

  #names(): SectionName[] {
    return [...[...this.#projects.keys()].map((id) => `project:${id}` as const), "overview", "quota"];
  }
}

function sameSource(one: PlanSource, other: PlanSource): boolean {
  return one.kind === "worktree" && other.kind === "worktree" ? one.id === other.id : one.kind === other.kind;
}

function reasonOf(error: unknown): NoAnswerReason {
  return error instanceof NoAnswer ? error.reason : "error";
}

/** Runs something whose failure must not cost the projects their data. Without the log, only the quiet mark is missing. */
function attempt(work: () => void): void {
  try {
    work();
  } catch {
    // The next look tries again.
  }
}
