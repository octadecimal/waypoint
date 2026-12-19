import { appendFileSync, statSync } from "node:fs";

import type { PrivateFolder } from "../private-folder/index.ts";

/** Counts and codes only. A person's text, a token, a ticket, a path or an address never goes in the log. */
export interface LogDetails {
  readonly code?: string;
  readonly count?: number;
}
export type Log = (event: string, details?: LogDetails) => void;

const FILE = "server.log";
const LIMIT = 1024 * 1024;

export const noLog: Log = () => undefined;

/** Adds lines to one private file, which starts again once it is over 1 MB when a server starts. */
export function openLog(folder: PrivateFolder): Log {
  const file = folder.file(FILE);
  folder.ensure(FILE);
  if (statSync(file).size >= LIMIT) folder.write(FILE, "");
  return (event, details = {}) => {
    const { code, count } = details;
    const line = { at: new Date().toISOString(), event, code: code === undefined || /^[\w-]{1,60}$/.test(code) ? code : "unnamed", count };
    try {
      appendFileSync(file, `${JSON.stringify(line)}\n`);
    } catch {
      // The server works without its log.
    }
  };
}

/** The code of an error, which unlike its message holds no path and no text of a person. */
export function codeOf(error: unknown): string {
  if (!(error instanceof Error)) return "unknown";
  return "code" in error && typeof error.code === "string" ? error.code : error.name;
}
