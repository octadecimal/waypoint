import { randomUUID } from "node:crypto";
import fs from "node:fs";
import { join } from "node:path";

/** Everything that 4.0 adds sits in one subfolder, which 3.x never reads. */
const PARTS = [".upshot-dashboard", "app"];
const ONLY_THE_OWNER = 0o077;
const isWindows = process.platform === "win32";
const pauseCell = new Int32Array(new SharedArrayBuffer(4));

export interface PrivateFolder {
  readonly path: string;
  /** The path of a file directly in the folder. */
  file(name: string): string;
  /** The text of a file, or null when it does not exist. */
  read(name: string): string | null;
  /** Replaces a file in one step, so that a reader never sees half of it. */
  write(name: string, text: string): void;
  /** Makes an empty file when there is none, and leaves one that exists alone, also when two processes do this at once. */
  ensure(name: string): void;
  /** An empty folder to start programs in, so that none of them picks up a file from where a command ran. */
  emptyFolder(): string;
}

/** Opens the app's private folder. Without `create`, a folder that does not exist gives null. */
export function openPrivateFolder(home: string, options: { create: true }): PrivateFolder;
export function openPrivateFolder(home: string, options: { create: boolean }): PrivateFolder | null;
export function openPrivateFolder(home: string, { create }: { create: boolean }): PrivateFolder | null {
  let path = fs.realpathSync.native(home);
  for (const part of PARTS) {
    path = join(path, part);
    if (!privateDirectory(path, create)) return null;
  }
  const file = (name: string) => join(path, name);
  return {
    path,
    file,
    read(name) {
      return isPrivateFile(file(name)) ? fs.readFileSync(file(name), "utf8") : null;
    },
    write(name, text) {
      isPrivateFile(file(name));
      const pending = file(`${name}.${randomUUID()}.tmp`);
      try {
        fs.writeFileSync(pending, text, { mode: 0o600, flag: "wx" });
        rename(pending, file(name));
      } finally {
        fs.rmSync(pending, { force: true });
      }
    },
    ensure(name) {
      try {
        fs.writeFileSync(file(name), "", { mode: 0o600, flag: "wx" });
      } catch (error) {
        if (!isPrivateFile(file(name))) throw error;
      }
    },
    emptyFolder() {
      const folder = file("empty");
      privateDirectory(folder, true);
      return folder;
    },
  };
}

function privateDirectory(path: string, create: boolean): boolean {
  if (create) fs.mkdirSync(path, { mode: 0o700, recursive: true });
  const status = fs.lstatSync(path, { throwIfNoEntry: false });
  if (status === undefined) return false;
  if (!status.isDirectory() || openToOthers(status)) throw new Error(`${path} must be a folder that only you can use.`);
  return true;
}

function isPrivateFile(path: string): boolean {
  const status = fs.lstatSync(path, { throwIfNoEntry: false });
  if (status === undefined) return false;
  if (!status.isFile() || status.nlink !== 1 || openToOthers(status)) throw new Error(`${path} must be a file that only you can use.`);
  return true;
}

/** Windows keeps other users out of a profile folder by itself, and its mode bits say nothing about that. */
function openToOthers(status: fs.Stats): boolean {
  return !isWindows && ((status.mode & ONLY_THE_OWNER) !== 0 || status.uid !== process.getuid?.());
}

/** On Windows a virus scanner can hold a new file open for a moment. */
function rename(from: string, to: string): void {
  for (let attempt = 0; ; attempt += 1) {
    try {
      fs.renameSync(from, to);
      return;
    } catch (error) {
      const passes = isWindows && error instanceof Error && "code" in error && (error.code === "EPERM" || error.code === "EBUSY");
      if (!passes || attempt === 5) throw error;
      Atomics.wait(pauseCell, 0, 0, 10 * 2 ** attempt);
    }
  }
}
