import { lstatSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import { isLocalPath } from "../library/index.ts";
import { type Registration, storeFolder } from "./registrations.ts";

export interface Inputs {
  /** Changes when a file that plans, history or worktrees come from may have changed. */
  git: string;
  /** Changes when an agent reported something. */
  reports: string;
  folders: string[];
}

const MOST_WORKTREES = 64;

/**
 * Looks at the files that a project's snapshot is built from, without starting Git. Equal answers mean that
 * nothing was seen to change. A change that this misses is found by the full rebuild each minute.
 */
export function inspectInputs(home: string, { id, path }: Registration): Inputs {
  const observations = join(storeFolder(home), "observations", id);
  const reports = describeFolder(observations);
  if (path === null || !isLocalPath(path)) return { git: "", reports, folders: [observations] };

  const own = gitFolders(path);
  const checkouts = own === null ? [path] : [path, ...linkedCheckouts(own.common)];
  const folders = checkouts.flatMap((checkout) => [join(checkout, "docs"), join(checkout, "docs", "plans")]);
  const refs = own === null ? [] : [
    join(own.common, "HEAD"), join(own.common, "packed-refs"), join(own.common, "logs", "HEAD"), join(own.folder, "HEAD"), join(own.folder, "logs", "HEAD"),
  ];
  const git = [
    ...checkouts.flatMap((checkout) => [describeFile(join(checkout, "docs", "plans.md")), describeFolder(join(checkout, "docs", "plans"))]),
    ...refs.map(describeFile),
    ...(own === null ? [] : [
      describeFolder(join(own.common, "refs", "heads")), describeFolder(join(own.common, "refs", "remotes", "origin")),
      ...childFolders(join(own.common, "worktrees")).flatMap((folder) => [describeFile(join(folder, "HEAD")), describeFile(join(folder, "logs", "HEAD"))]),
    ]),
  ].join("\n");
  return { git, reports, folders: [observations, ...folders] };
}

function gitFolders(checkout: string): { folder: string; common: string } | null {
  const entry = join(checkout, ".git");
  const folder = lstatSync(entry, { throwIfNoEntry: false })?.isDirectory() === true ? entry : pointer(entry, /^gitdir: (.+)$/m, checkout);
  if (folder === null) return null;
  return { folder, common: pointer(join(folder, "commondir"), /^(.+)$/m, folder) ?? folder };
}

function linkedCheckouts(common: string): string[] {
  return childFolders(join(common, "worktrees")).flatMap((folder) => {
    const entry = pointer(join(folder, "gitdir"), /^(.+)$/m, folder);
    return entry === null ? [] : [dirname(entry)];
  });
}

/** The local path that a small Git file names, or null. */
function pointer(file: string, pattern: RegExp, from: string): string | null {
  try {
    const [, named = ""] = pattern.exec(readFileSync(file, "utf8")) ?? [];
    const path = named === "" ? "" : resolve(from, named.trim());
    return isLocalPath(path) ? path : null;
  } catch {
    return null;
  }
}

function childFolders(folder: string): string[] {
  return entries(folder).slice(0, MOST_WORKTREES).map((name) => join(folder, name));
}

function entries(folder: string): string[] {
  try {
    return readdirSync(folder).sort();
  } catch {
    return [];
  }
}

function describeFolder(folder: string): string {
  return entries(folder).filter((name) => !name.endsWith(".lock") && !name.endsWith(".tmp"))
    .map((name) => `${name} ${describeFile(join(folder, name))}`).join("\n");
}

function describeFile(path: string): string {
  try {
    const { mtimeMs, size, ino } = statSync(path);
    return `${String(mtimeMs)} ${String(size)} ${String(ino)}`;
  } catch {
    return "missing";
  }
}
