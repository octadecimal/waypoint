import { z } from "zod";

import type { Database } from "../database/index.ts";
import type { Report } from "../protocol/index.ts";

const MINUTE = 60_000;
const SILENCE = 15 * MINUTE;
const LONGER_THAN_USUAL = 3;
const FEWEST_GAPS = 3;
/** After this long, 3.x no longer calls a task current, so it is not called quiet either. */
const CURRENT = 60 * MINUTE;
const MOST_REPORTS = 20;

/** Whether a task that reported at these times, oldest first, has been silent for much longer than usual. */
export function isQuiet(reports: readonly number[], now: number): boolean {
  const last = reports.at(-1);
  const gaps = reports.slice(1).map((at, index) => at - (reports[index] ?? at)).sort((a, b) => a - b);
  if (last === undefined || gaps.length < FEWEST_GAPS) return false;
  const silence = now - last;
  return silence > SILENCE && silence > LONGER_THAN_USUAL * median(gaps) && silence <= CURRENT;
}

function median(sorted: readonly number[]): number {
  const middle = sorted.slice(Math.ceil(sorted.length / 2) - 1, Math.floor(sorted.length / 2) + 1);
  return middle.reduce((sum, value) => sum + value, 0) / middle.length;
}

const rowSchema = z.object({ attempt: z.string(), at: z.int() });

/** Remembers when each running attempt reported. The 3.x files keep only the last report of each. */
export class ActivityLog {
  readonly #database: Database;

  constructor(database: Database) {
    this.#database = database;
  }

  /** Takes a project's running attempts with the last report of each. An attempt that is not among them has ended. */
  record(project: string, reports: readonly Report[]): void {
    const known = this.#read(project);
    const added = reports.filter((report) => known.get(attemptOf(report))?.includes(report.at) !== true);
    const running = new Set(reports.map(attemptOf));
    const ended = [...known.keys()].filter((attempt) => !running.has(attempt));
    if (added.length === 0 && ended.length === 0) return;
    this.#database.write("activity", (sql) => {
      const remove = sql.prepare("DELETE FROM reports WHERE project = ? AND attempt = ?");
      for (const attempt of ended) remove.run(project, attempt);
      const insert = sql.prepare("INSERT OR IGNORE INTO reports (project, attempt, at) VALUES (?, ?, ?)");
      const trim = sql.prepare(`DELETE FROM reports WHERE project = ?1 AND attempt = ?2 AND at NOT IN
        (SELECT at FROM reports WHERE project = ?1 AND attempt = ?2 ORDER BY at DESC LIMIT ${String(MOST_REPORTS)})`);
      for (const report of added) {
        insert.run(project, attemptOf(report), report.at);
        trim.run(project, attemptOf(report));
      }
    });
  }

  /** The project's quiet tasks, with the time of each one's last report. */
  quietTasks(project: string, now: number): Map<string, number> {
    return new Map([...this.#read(project)].flatMap(([attempt, times]) => {
      const [task = ""] = attempt.split(" ");
      const last = times.at(-1);
      return last !== undefined && isQuiet(times, now) ? [[task, last]] : [];
    }));
  }

  /** Forgets the projects that are no longer registered. */
  keepOnly(projects: readonly string[]): void {
    const stored = this.#database.read((sql) => z.array(z.object({ project: z.string() })).parse(sql.prepare("SELECT DISTINCT project FROM reports").all()));
    const gone = stored.filter(({ project }) => !projects.includes(project));
    if (gone.length === 0) return;
    this.#database.write("activity", (sql) => {
      for (const { project } of gone) sql.prepare("DELETE FROM reports WHERE project = ?").run(project);
    });
  }

  #read(project: string): Map<string, number[]> {
    const rows = this.#database.read((sql) => z.array(rowSchema).parse(sql.prepare("SELECT attempt, at FROM reports WHERE project = ? ORDER BY attempt, at").all(project)));
    const times = new Map<string, number[]>();
    for (const { attempt, at } of rows) times.set(attempt, [...(times.get(attempt) ?? []), at]);
    return times;
  }
}

/** Neither part holds a space. */
function attemptOf({ taskId, attemptId }: Report): string {
  return `${taskId} ${attemptId}`;
}
