import { randomUUID } from "node:crypto";
import { join } from "node:path";

import type { PlanDocument, PlanSource } from "../../shared/plan.ts";
import { ActivityLog } from "../activity/index.ts";
import { appFolder, type Database, openDatabase } from "../database/index.ts";
import { SectionStore } from "../sections/index.ts";
import { type FolderWatcher, Snapshots } from "../snapshots/index.ts";

export interface DataCoreOptions {
  /** The folder that holds `.upshot-dashboard`. */
  home: string;
  build: string;
  version: string;
  runId?: string;
  workerFile?: string;
  now?: () => number;
  watchFolders?: (changed: () => void) => FolderWatcher;
}

/** Everything that the server knows, apart from who asks. */
export interface DataCore {
  /** The current state, and every change to it. */
  sections: SectionStore;
  /** The app's one database, which the areas of later slices share. */
  database: Database;
  /** The whole text of one version of a plan, or null when there is no such version. */
  plan: (projectId: string, plan: string, source: PlanSource) => PlanDocument | null;
  /** Builds every section again, and resolves when that is done. */
  refresh: () => Promise<void>;
  /** Stops the checks and the worker, then closes the database. It may be called twice. */
  close: () => Promise<void>;
}

/**
 * Opens the data behind the dashboard and starts to keep it current. It throws `DatabaseRefused` when the app's
 * file comes from a newer version. Whoever opens it also closes it.
 */
export function openDataCore({ home, build, version, runId = randomUUID(), workerFile = WORKER, now = () => Date.now(), watchFolders }: DataCoreOptions): DataCore {
  const database = openDatabase(appFolder(home));
  const sections = new SectionStore(now);
  const server = { runId, version, build, startedAt: new Date(now()).toISOString() };
  sections.set({ name: "server", data: { ...server, ready: false } });
  const snapshots = new Snapshots({ home, workerFile, sections, activity: new ActivityLog(database), now, watchFolders });
  let closing: Promise<void> | null = null;
  void snapshots.refresh().then(() => {
    if (closing === null) sections.set({ name: "server", data: { ...server, ready: true } });
  });
  return {
    sections,
    database,
    plan: (projectId, plan, source) => snapshots.plan(projectId, plan, source),
    refresh: () => snapshots.refresh(),
    close: () => closing ??= snapshots.close().finally(() => { database.close(); }),
  };
}

/** A built module has the worker beside it. */
const WORKER = join(import.meta.dirname, "worker.mjs");
