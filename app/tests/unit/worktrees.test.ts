import assert from "node:assert/strict";
import { mkdirSync, rmSync, symlinkSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { readProject } from "../../server/builder/index.ts";
import type { PlanVersion } from "../../shared/plan.ts";
import { commit, git, INDEX, plan, repository, temporaryFolder, write } from "./git-fixture.ts";

const home = temporaryFolder();
let count = 0;

function setUp(): { root: string; worktree: (branch: string) => string; versions: () => string[]; read: () => ReturnType<typeof readProject> } {
  count += 1;
  const folder = join(home, String(count));
  const root = repository(folder);
  const read = () => readProject({ home, registration: { id: "a".repeat(64), name: "Atlas", path: root }, now: Date.now(), fresh: true, known: [] });
  return {
    root,
    worktree(branch) {
      const path = join(folder, branch);
      git(root, "worktree", "add", "-q", "-b", branch, path);
      return path;
    },
    read,
    versions() {
      const { section } = read();
      assert.ok(section.state === "available");
      return section.planVersions.map(describe);
    },
  };
}

function describe({ plan: name, source, title, state }: PlanVersion): string {
  return `${name} ${source.kind === "default" ? "default" : String(source.branch)}: ${title}, ${String(state)}`;
}

const SYNC = "sync.md default: Offline sync, active";

test("a new plan and an uncommitted edit in worktrees are listed after the default branch's versions", () => {
  const { worktree, versions } = setUp();
  commit(worktree("plan-hooks"), { "docs/plans.md": INDEX, "docs/plans/hooks.md": plan("Webhook retries", "proposed") });
  write(worktree("edit-sync"), { "docs/plans/sync.md": plan("Offline sync, again", "active") });
  write(worktree("untracked"), { "docs/plans/carts.md": plan("Saved carts", "proposed") });
  assert.deepEqual(versions(), [
    SYNC, "carts.md untracked: Saved carts, proposed", "hooks.md plan-hooks: Webhook retries, proposed", "sync.md edit-sync: Offline sync, again, active",
  ]);
});

test("a worktree that is only behind adds nothing, and neither does one whose change reached the default branch", () => {
  const { root, worktree, versions } = setUp();
  worktree("behind");
  const squashed = worktree("squashed");
  commit(squashed, { "docs/plans/sync.md": plan("Offline sync, second", "active") });
  commit(root, { "docs/plans/sync.md": plan("Offline sync, second", "active") }, "docs: squash");
  commit(root, { "docs/plans/sync.md": plan("Offline sync, third", "complete") });
  assert.deepEqual(versions(), ["sync.md default: Offline sync, third, complete"]);
  write(squashed, { "docs/plans/sync.md": plan("Offline sync, fourth", "active") });
  assert.deepEqual(versions(), ["sync.md default: Offline sync, third, complete", "sync.md squashed: Offline sync, fourth, active"]);
});

test("two worktrees with the same text show once, whatever their line endings", () => {
  const { worktree, versions } = setUp();
  const text = plan("Webhook retries", "proposed");
  write(worktree("one"), { "docs/plans/hooks.md": text });
  write(worktree("two"), { "docs/plans/hooks.md": text.replaceAll("\n", "\r\n") });
  assert.deepEqual(versions(), [SYNC, "hooks.md one: Webhook retries, proposed"]);
});

test("a removed worktree takes its version away", () => {
  const { root, worktree, versions } = setUp();
  const path = worktree("plan-hooks");
  commit(path, { "docs/plans/hooks.md": plan("Webhook retries", "proposed") });
  assert.equal(versions().length, 2);
  rmSync(path, { recursive: true });
  assert.deepEqual(versions(), [SYNC]);
  git(root, "worktree", "prune");
  assert.deepEqual(versions(), [SYNC]);
});

test("a plans folder that is a link to another place is not read", () => {
  const { worktree, versions } = setUp();
  const path = worktree("linked");
  const elsewhere = join(home, "elsewhere", String(count));
  write(elsewhere, { "secret.md": plan("Secret", "proposed"), "sync.md": plan("Secret", "proposed") });
  rmSync(join(path, "docs", "plans"), { recursive: true });
  symlinkSync(elsewhere, join(path, "docs", "plans"), "junction");
  assert.deepEqual(versions(), [SYNC]);
  unlinkSync(join(path, "docs", "plans"));
  mkdirSync(join(path, "docs", "plans"));
  write(path, { "docs/plans/hooks.md": plan("Webhook retries", "proposed") });
  assert.deepEqual(versions(), [SYNC, "hooks.md linked: Webhook retries, proposed"]);
});

test("the text of each version is read whole, and no path leaves with it", () => {
  const { root, worktree, read } = setUp();
  commit(worktree("plan-hooks"), { "docs/plans/hooks.md": plan("Webhook retries", "proposed") });
  const result = read();
  assert.equal(result.contents.length, 2);
  for (const path of [root, home]) {
    for (const form of [path, path.replaceAll("\\", "/"), path.replaceAll("\\", "\\\\")]) assert.ok(!JSON.stringify(result).includes(form), form);
  }
});
