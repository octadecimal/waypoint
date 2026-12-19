import { lstatSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { z } from "zod";

import { privateDirectory } from "../library/index.ts";
import { activity } from "./migrations/activity.ts";
import { devices } from "./migrations/devices.ts";
import { inbox } from "./migrations/inbox.ts";
import { quota } from "./migrations/quota.ts";
import { settings } from "./migrations/settings.ts";

/**
 * One area's schema changes, oldest first. A change's number is its place in the list, so a released one is never
 * edited, moved or removed. An area that has no tables yet has an empty list.
 */
export interface AreaMigrations {
  area: string;
  steps: readonly string[];
}

export const AREAS = [activity, devices, inbox, quota, settings] as const;
const FILE = "dashboard.sqlite";
const LOCK_WAIT_MS = 5_000;
const CHECK_MS = 500;

/** The file was written by a newer version of Upshot, or is not this database. Nothing in it was changed. */
export class DatabaseRefused extends Error {
  readonly reason: "newer" | "unreadable" | "unsafe";

  constructor(reason: DatabaseRefused["reason"], cause?: unknown) {
    super({
      newer: "The dashboard's data was written by a newer version of Upshot.",
      unreadable: "The dashboard's data file cannot be read.",
      unsafe: "The dashboard's data file is not a private file of its own.",
    }[reason], { cause });
    this.name = "DatabaseRefused";
    this.reason = reason;
  }
}

export interface Database {
  /** Reads in one transaction, so that every statement sees the same moment. */
  read<Result>(query: (sql: DatabaseSync) => Result): Result;
  /** Checks and changes in one transaction, then tells everyone who watches the area, in every process. */
  write<Result>(area: string, change: (sql: DatabaseSync) => Result): Result;
  /** Calls back after each change to an area. A change that another process made is seen within a second. */
  watch(area: string, changed: () => void): () => void;
  close(): void;
}

/** The private folder for everything that 4.0 adds. 3.x never reads it. */
export function appFolder(home: string): string {
  const store = join(home, ".upshot-dashboard");
  privateDirectory(store, true);
  const folder = join(store, "app");
  privateDirectory(folder, true);
  return folder;
}

/** Opens the app's one database in `folder`, creating it and bringing every area up to date. */
export function openDatabase(folder: string, areas: readonly AreaMigrations[] = AREAS): Database {
  const file = join(folder, FILE);
  for (const suffix of ["", "-wal", "-shm"]) {
    const entry = lstatSync(file + suffix, { throwIfNoEntry: false });
    if (entry !== undefined && (!entry.isFile() || entry.nlink > 1)) throw new DatabaseRefused("unsafe");
  }
  const sql = new DatabaseSync(file, { timeout: LOCK_WAIT_MS });
  try {
    // Looks first, because turning on the write-ahead log already changes the file.
    versionsIn(sql, areas);
    turnOnLog(sql);
    sql.exec("PRAGMA foreign_keys = ON; PRAGMA secure_delete = ON");
    migrate(sql, areas);
    return new SharedDatabase(sql);
  } catch (error) {
    sql.close();
    throw error instanceof DatabaseRefused ? error : new DatabaseRefused("unreadable", error);
  }
}

/** SQLite waits for a lock everywhere but here: it refuses at once when another process writes to a file that has no log yet. */
function turnOnLog(sql: DatabaseSync): void {
  const limit = performance.now() + LOCK_WAIT_MS;
  for (;;) {
    try {
      sql.exec("PRAGMA journal_mode = WAL");
      return;
    } catch (error) {
      if (!busySchema.safeParse(error).success || performance.now() > limit) throw error;
      Atomics.wait(PAUSE, 0, 0, 10);
    }
  }
}

const PAUSE = new Int32Array(new SharedArrayBuffer(4));
const busySchema = z.object({ errcode: z.literal(5) });
const versionSchema = z.object({ area: z.string(), version: z.int().positive() });

function versionsIn(sql: DatabaseSync, areas: readonly AreaMigrations[]): Map<string, number> {
  const ready = sql.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'areas'").get() !== undefined;
  const rows = ready ? z.array(versionSchema).parse(sql.prepare("SELECT area, version FROM areas WHERE version > 0").all()) : [];
  const known = new Map(areas.map(({ area, steps }) => [area, steps.length]));
  if (rows.some(({ area, version }) => version > (known.get(area) ?? 0))) throw new DatabaseRefused("newer");
  return new Map(rows.map(({ area, version }) => [area, version]));
}

function migrate(sql: DatabaseSync, areas: readonly AreaMigrations[]): void {
  const behind = () => {
    const versions = versionsIn(sql, areas);
    return areas.filter(({ area, steps }) => (versions.get(area) ?? 0) < steps.length).map((one) => ({ ...one, from: versions.get(one.area) ?? 0 }));
  };
  // Two processes may open a new file at once. The second one waits here, and then finds nothing left to do.
  transaction(sql, "IMMEDIATE", () => {
    sql.exec("CREATE TABLE IF NOT EXISTS areas (area TEXT PRIMARY KEY, version INTEGER NOT NULL DEFAULT 0, changes INTEGER NOT NULL DEFAULT 0) STRICT");
    for (const { area, steps, from } of behind()) {
      for (const step of steps.slice(from)) sql.exec(step);
      sql.prepare("INSERT INTO areas (area, version) VALUES (?, ?) ON CONFLICT (area) DO UPDATE SET version = excluded.version").run(area, steps.length);
    }
  });
}

function transaction<Result>(sql: DatabaseSync, kind: "DEFERRED" | "IMMEDIATE", work: () => Result): Result {
  sql.exec(`BEGIN ${kind}`);
  try {
    const result = work();
    sql.exec("COMMIT");
    return result;
  } catch (error) {
    if (sql.isTransaction) sql.exec("ROLLBACK");
    throw error;
  }
}

class SharedDatabase implements Database {
  readonly #sql: DatabaseSync;
  readonly #watchers = new Map<string, Set<() => void>>();
  readonly #timer: NodeJS.Timeout;
  #dataVersion: number;
  #changes: Map<string, number>;

  constructor(sql: DatabaseSync) {
    this.#sql = sql;
    this.#dataVersion = this.#readDataVersion();
    this.#changes = this.#readChanges();
    this.#timer = setInterval(() => { this.#look(); }, CHECK_MS);
    this.#timer.unref();
  }

  read<Result>(query: (sql: DatabaseSync) => Result): Result {
    return transaction(this.#sql, "DEFERRED", () => query(this.#sql));
  }

  write<Result>(area: string, change: (sql: DatabaseSync) => Result): Result {
    const result = transaction(this.#sql, "IMMEDIATE", () => {
      const changed = change(this.#sql);
      this.#sql.prepare("INSERT INTO areas (area, changes) VALUES (?, 1) ON CONFLICT (area) DO UPDATE SET changes = changes + 1").run(area);
      return changed;
    });
    this.#announce();
    return result;
  }

  watch(area: string, changed: () => void): () => void {
    const watchers = this.#watchers.get(area) ?? new Set();
    this.#watchers.set(area, watchers.add(changed));
    return () => { watchers.delete(changed); };
  }

  close(): void {
    clearInterval(this.#timer);
    this.#watchers.clear();
    if (this.#sql.isOpen) this.#sql.close();
  }

  /** SQLite raises `data_version` only when another connection committed, so a quiet check reads no table. */
  #look(): void {
    try {
      const version = this.#readDataVersion();
      if (version === this.#dataVersion) return;
      this.#announce();
      this.#dataVersion = version;
    } catch {
      // The file is locked or gone for the moment. The next check looks again.
    }
  }

  #announce(): void {
    const before = this.#changes;
    this.#changes = this.#readChanges();
    for (const [area, changes] of this.#changes) {
      if (changes !== (before.get(area) ?? 0)) for (const changed of this.#watchers.get(area) ?? []) changed();
    }
  }

  #readDataVersion(): number {
    return z.object({ data_version: z.number() }).parse(this.#sql.prepare("PRAGMA data_version").get()).data_version;
  }

  #readChanges(): Map<string, number> {
    const rows = z.array(z.object({ area: z.string(), changes: z.number() })).parse(this.#sql.prepare("SELECT area, changes FROM areas").all());
    return new Map(rows.map(({ area, changes }) => [area, changes]));
  }
}
