import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after } from "node:test";

/** A folder that is removed after the tests of the file. */
export function temporaryFolder(): string {
  const folder = realpathSync.native(mkdtempSync(join(tmpdir(), "upshot-app-")));
  after(() => { rmSync(folder, { recursive: true, force: true, maxRetries: 5 }); });
  return folder;
}

export function git(folder: string, ...args: string[]): string {
  const settings = ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "core.autocrlf=false", "-c", "commit.gpgsign=false"];
  return execFileSync("git", [...settings, "-C", folder, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

export function write(folder: string, files: Readonly<Record<string, string>>): void {
  for (const [name, text] of Object.entries(files)) {
    const path = join(folder, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  }
}

export function commit(folder: string, files: Readonly<Record<string, string>>, message = "docs: change"): void {
  write(folder, files);
  git(folder, "add", "-A");
  git(folder, "commit", "-q", "-m", message);
}

export function plan(title: string, state: string, body = "## Goal\n\nText.\n"): string {
  return `# ${title}\n\n**Status:** ${state}\n\n${body}`;
}

export const INDEX = "# Plans\n\n| Plan |\n| --- |\n| [Sync](plans/sync.md) |\n";

/** A repository on `main` with one plan, `sync.md`. */
export function repository(parent: string, name = "atlas"): string {
  const root = join(parent, name);
  mkdirSync(root, { recursive: true });
  git(root, "init", "-q", "-b", "main");
  commit(root, { "docs/plans.md": INDEX, "docs/plans/sync.md": plan("Offline sync", "active") });
  return root;
}
