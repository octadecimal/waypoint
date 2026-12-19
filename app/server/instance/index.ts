import { randomInt } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

import { z } from "zod";

import type { PrivateFolder } from "../private-folder/index.ts";

const FILE = "server.json";
const LOCK = "server.lock";
const SQLITE_BUSY = 5;
const PORT_ATTEMPTS = 20;
const recordSchema = z.object({
  /** Kept after a stop, so that the dashboard's address stays the same. */
  port: z.int().min(1).max(65535),
  run: z.object({ id: z.string(), pid: z.int().positive(), control: z.string() }).nullable(),
});

/** Where the last server listened, and what a command needs to reach the one that runs now. */
export type ServerRecord = z.infer<typeof recordSchema>;

/** The record, or null when there is none or it is damaged: the next start then writes a new one. */
export function readRecord(folder: PrivateFolder): ServerRecord | null {
  const text = folder.read(FILE);
  if (text === null) return null;
  try {
    return recordSchema.parse(JSON.parse(text));
  } catch {
    return null;
  }
}

export function writeRecord(folder: PrivateFolder, record: ServerRecord): void {
  folder.write(FILE, `${JSON.stringify(record)}\n`);
}

/**
 * Takes the lock that only one server of this person can hold, and returns what releases it. `null` means
 * that another server has it. The system itself holds the lock, through a transaction that SQLite keeps open,
 * and drops it when the process ends in any way. A crash therefore leaves no stale lock behind, and no
 * process number has to be trusted.
 */
export function takeLock(folder: PrivateFolder): (() => void) | null {
  // Never replaced: a second file of this name would be a second lock.
  folder.ensure(LOCK);
  const database = new DatabaseSync(folder.file(LOCK));
  try {
    database.exec("BEGIN EXCLUSIVE");
  } catch (error) {
    database.close();
    if (error instanceof Error && "errcode" in error && error.errcode === SQLITE_BUSY) return null;
    throw error;
  }
  return () => { database.close(); };
}

/** Below the ports that Windows and Linux hand out by themselves, so that the saved one is rarely taken. */
function randomPort(): number {
  return randomInt(20_000, 30_000);
}

/**
 * Listens on the saved port when it is free, and otherwise on a new one. This server holds the lock, so
 * whatever is on the saved port is not this person's server. It is not asked to prove anything, and no sign-in
 * survives, because the ones for the old address ended with the server that made them.
 */
export async function listenOnFreePort(
  listen: (port: number) => Promise<unknown>,
  saved: number | null,
  pickPort: () => number = randomPort,
): Promise<number> {
  for (let attempt = 1, port = saved ?? pickPort(); ; attempt += 1, port = pickPort()) {
    try {
      await listen(port);
      return port;
    } catch (error) {
      // Windows answers EACCES for a port that it keeps for itself.
      const taken = error instanceof Error && "code" in error && (error.code === "EADDRINUSE" || error.code === "EACCES");
      if (!taken || attempt === PORT_ATTEMPTS) throw error;
    }
  }
}
