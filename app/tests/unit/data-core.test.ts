import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { setImmediate as turn } from "node:timers/promises";

import { type DataCore, openDataCore } from "../../server/data/index.ts";
import type { AvailableProject, ProjectSection } from "../../shared/project.ts";
import type { Section, SectionName } from "../../shared/sections.ts";
import { commit, git, INDEX, plan, temporaryFolder, write } from "./git-fixture.ts";
import { openStore, type Store } from "./store-fixture.ts";

const parent = temporaryFolder();
const SECOND = 1_000;
const MINUTE = 60 * SECOND;
let count = 0;

/** Waits for something that the real worker thread does, while the clock of the test stands still. */
async function until(condition: () => boolean, what: string): Promise<void> {
  const limit = performance.now() + 15_000;
  while (!condition()) {
    assert.ok(performance.now() < limit, `Waited too long until ${what}.`);
    await turn();
  }
}

interface Setup extends Store {
  home: string;
  /** Every section that was sent. */
  sent: Section[];
  remove: (id: string) => void;
  behave: (subject: string, behavior: string) => void;
  /** Says that a file changed, as a watched folder would. */
  hint: () => void;
  asked: () => string[];
  timesAsked: (subject: string) => number;
  open: () => DataCore;
}

/** A home folder of its own with a clock that only the test moves. No folder is watched, so each file event is a missed one. */
function setUp(t: TestContext): Setup {
  count += 1;
  const home = join(parent, String(count));
  t.mock.timers.enable({ apis: ["Date", "setInterval", "setTimeout"], now: Date.UTC(2026, 11, 19, 14, 32) });
  const sent: Section[] = [];
  const cores: DataCore[] = [];
  let changed: () => void = () => undefined;
  const asked = () => existsSync(join(home, "asked")) ? readFileSync(join(home, "asked"), "utf8").trimEnd().split("\n") : [];
  t.after(async () => { for (const core of cores) await core.close(); });
  return {
    ...openStore(home),
    home,
    sent,
    remove: (id) => { rmSync(join(home, ".upshot-dashboard", "projects", `${id}.json`)); },
    behave: (subject, behavior) => { writeFileSync(join(home, "behavior"), `${subject} ${behavior}`); },
    hint: () => { changed(); },
    asked,
    timesAsked: (subject) => asked().filter((one) => one === subject).length,
    open: () => {
      const core = openDataCore({
        home, build: "0123456789ab", version: "4.0.0", workerFile: join(import.meta.dirname, "fake-worker.ts"),
        watchFolders(notify) {
          changed = notify;
          return { follow: () => undefined, close: () => undefined };
        },
      });
      core.sections.subscribe((section) => { sent.push(section); });
      cores.push(core);
      return core;
    },
  };
}

function dataOf(core: DataCore, id: string): ProjectSection | undefined {
  const section = core.sections.get(`project:${id}`);
  return section !== undefined && "id" in section.data ? section.data : undefined;
}

function available(core: DataCore, id: string): AvailableProject {
  const data = dataOf(core, id);
  assert.ok(data?.state === "available", JSON.stringify(data));
  return data;
}

const states = (core: DataCore, id: string) => available(core, id).tasks.map(({ state }) => state);
const staleOf = (core: DataCore, name: SectionName) => core.sections.get(name)?.stale;

test("a broken project is unavailable, and the one beside it is whole", async (t) => {
  const { home, register, publish, open } = setUp(t);
  const good = register("Atlas");
  const broken = register("Grove");
  publish(good.id, "started");
  writeFileSync(join(home, ".upshot-dashboard", "projects", `${broken.id}.json`), "{}");
  const core = open();
  await core.refresh();
  assert.deepEqual(states(core, good.id), ["started"]);
  assert.deepEqual(dataOf(core, broken.id), { id: broken.id, name: "Unreadable project", state: "unavailable", reason: "invalid-data" });
  const overview = core.sections.get("overview");
  assert.ok(overview?.name === "overview");
  assert.deepEqual(new Map(overview.data.projects.map(({ name, state }) => [name, state])), new Map([["Atlas", "available"], ["Unreadable project", "unavailable"]]));
  assert.deepEqual(overview.data.activeCount, { coverage: "incomplete", verified: 1 });
});

test("a change that no file event reported is found by the next check", async (t) => {
  const { register, publish, open, sent, asked } = setUp(t);
  const { id } = register("Atlas");
  const other = register("Grove");
  const core = open();
  await core.refresh();
  publish(id, "started");
  const [sentBefore, askedBefore] = [sent.length, asked().length];
  t.mock.timers.tick(5 * SECOND);
  await until(() => states(core, id).length === 1, "the new task is there");
  await core.refresh();
  assert.deepEqual(asked().slice(askedBefore, askedBefore + 2), ["scan", id], "only the changed project is built");
  assert.deepEqual(sent.slice(sentBefore).map(({ name }) => name), [`project:${id}`, "overview"], "nothing else is sent");
  assert.ok(asked().slice(askedBefore + 2).includes(other.id), "a refresh builds every project");
});

test("a burst of file events leads to one look", async (t) => {
  const { register, publish, open, hint, timesAsked } = setUp(t);
  const { id } = register("Atlas");
  const core = open();
  await core.refresh();
  const before = timesAsked("scan");
  publish(id, "started");
  for (let event = 0; event < 20; event += 1) hint();
  t.mock.timers.tick(100);
  await until(() => states(core, id).length === 1, "the new task is there");
  for (let wait = 0; wait < 50; wait += 1) await turn();
  assert.equal(timesAsked("scan"), before + 1);
});

test("everything is built again every minute, also when nothing seems to have changed", async (t) => {
  const { register, open, timesAsked, sent } = setUp(t);
  const { id } = register("Atlas");
  const core = open();
  await core.refresh();
  const [built, sentBefore] = [timesAsked(id), sent.length];
  for (let check = 1; check < 12; check += 1) {
    const scans = timesAsked("scan");
    t.mock.timers.tick(5 * SECOND);
    await until(() => timesAsked("scan") > scans, "the check ran");
  }
  assert.equal(timesAsked(id), built);
  t.mock.timers.tick(5 * SECOND);
  await until(() => timesAsked(id) > built, "the project is built again");
  await core.refresh();
  assert.equal(sent.length, sentBefore, "an unchanged section sends nothing");
});

for (const [behavior, reason, happens] of [["hang", "timeout", "hangs"], ["crash", "crash", "crashes"], ["fail", "error", "fails"]] as const) {
  test(`when a worker ${happens}, the last good section stays, marked with its age, and a new worker goes on`, async (t) => {
    const { register, publish, open, behave, timesAsked } = setUp(t);
    const { id } = register("Atlas");
    const other = register("Grove");
    const core = open();
    await core.refresh();
    const since = new Date(Date.now()).toISOString();
    behave(id, behavior);
    publish(id, "started");
    publish(other.id, "started");
    t.mock.timers.tick(5 * SECOND);
    const before = timesAsked(id);
    await until(() => timesAsked(id) > before, "the worker has the question");
    if (behavior === "hang") {
      t.mock.timers.tick(30 * SECOND - 1);
      for (let wait = 0; wait < 50; wait += 1) await turn();
      assert.equal(staleOf(core, `project:${id}`), null);
      t.mock.timers.tick(1);
    }
    await until(() => staleOf(core, `project:${id}`) !== null, "the section is stale");
    assert.deepEqual(staleOf(core, `project:${id}`), { since, reason });
    assert.deepEqual(states(core, id), []);
    await until(() => states(core, other.id).length === 1, "the other project goes on");
    assert.equal(staleOf(core, `project:${other.id}`), null);

    behave("nobody", "hang");
    await core.refresh();
    assert.equal(staleOf(core, `project:${id}`), null);
    assert.deepEqual(states(core, id), ["started"]);
  });
}

test("a project that never gave an answer is unavailable", async (t) => {
  const { register, open, behave } = setUp(t);
  const { id } = register("Atlas");
  behave(id, "crash");
  const core = open();
  await core.refresh();
  assert.deepEqual(dataOf(core, id), { id, name: "Atlas", state: "unavailable", reason: "no-answer" });
  await core.refresh();
  assert.equal(staleOf(core, `project:${id}`), null);
});

test("when the projects cannot be listed, every section stays and is marked", async (t) => {
  const { register, open, behave } = setUp(t);
  const { id } = register("Atlas");
  const core = open();
  await core.refresh();
  behave("scan", "crash");
  await core.refresh();
  for (const name of [`project:${id}`, "overview", "quota"] as const) assert.equal(staleOf(core, name)?.reason, "crash", name);
  assert.equal(staleOf(core, "server"), null);
});

test("a project that is no longer registered goes away", async (t) => {
  const { register, remove, open } = setUp(t);
  const { id } = register("Atlas");
  const other = register("Grove");
  const core = open();
  await core.refresh();
  remove(id);
  await core.refresh();
  assert.equal(core.sections.get(`project:${id}`), undefined);
  const overview = core.sections.get("overview");
  assert.ok(overview?.name === "overview");
  assert.deepEqual(overview.data.projects.map((project) => project.id), [other.id]);
});

test("a running task that stops reporting is called quiet, until it reports again or is no longer current", async (t) => {
  const { register, publish, open } = setUp(t);
  const { id } = register("Atlas");
  const core = open();
  for (let report = 0; report < 4; report += 1) {
    if (report > 0) t.mock.timers.tick(MINUTE);
    publish(id, "started");
    await core.refresh();
  }
  const last = new Date(Date.now()).toISOString();
  const quiet = async (minutes: number) => {
    t.mock.timers.tick(minutes * MINUTE);
    await core.refresh();
    return available(core, id).tasks[0]?.quietSince;
  };
  assert.equal(await quiet(15), null);
  assert.equal(await quiet(1), last);
  assert.equal(await quiet(45), null, "61 minutes after the last report");
  publish(id, "completed");
  assert.equal(await quiet(0), null);
});

test("the whole text of each version of a plan can be read", async (t) => {
  const { home, register, open } = setUp(t);
  const { id, root } = register("Atlas");
  git(root, "worktree", "add", "-q", "-b", "plan-hooks", join(home, "hooks"));
  write(join(home, "hooks"), { "docs/plans/sync.md": plan("Offline sync, again", "active") });
  const core = open();
  await core.refresh();
  const { planVersions } = available(core, id);
  const texts = planVersions.map(({ source }) => core.plan(id, "sync.md", source)?.title);
  assert.deepEqual(texts, ["Offline sync", "Offline sync, again"]);
  assert.equal(core.plan(id, "sync.md", { kind: "worktree", id: "f".repeat(64), branch: null }), null);
  assert.equal(core.plan("f".repeat(64), "sync.md", { kind: "default" }), null);
  commit(root, { "docs/plans/sync.md": plan("Offline sync, third", "active") });
  await core.refresh();
  assert.equal(core.plan(id, "sync.md", { kind: "default" })?.title, "Offline sync, third");
  assert.ok(!JSON.stringify([core.sections.list("pc"), core.plan(id, "sync.md", { kind: "default" })]).includes(JSON.stringify(home).slice(1, -1)));
});

test("a plan is read again when only the planning index changed", async (t) => {
  const { register, open } = setUp(t);
  const { id, root } = register("Atlas");
  const slice = "## Slices\n\n### Slice 1: Queue\n\n- **Status:** proposed\n- **Points:** 3\n\nText.\n";
  commit(root, { "docs/plans/sync.md": plan("Offline sync", "active", slice) });
  const core = open();
  const slices = async () => {
    await core.refresh();
    return core.plan(id, "sync.md", { kind: "default" })?.slices.map(({ title }) => title);
  };
  assert.deepEqual(await slices(), [], "the index does not declare the field");
  for (const [index, expected] of [[`${INDEX}\n## Slice fields\n\n- **Points**\n`, ["Queue"]], [INDEX, []]] as const) {
    commit(root, { "docs/plans.md": index });
    assert.deepEqual(await slices(), expected);
  }
});

test("the main thread goes on while a slow snapshot runs", async (t) => {
  const { home, register, open, behave, timesAsked } = setUp(t);
  const { id } = register("Atlas");
  const core = open();
  await core.refresh();
  behave(id, "wait");
  const before = timesAsked(id);
  const refreshed = core.refresh();
  await until(() => timesAsked(id) > before, "the worker is busy");
  let turns = 0;
  while (turns < 1_000) {
    await turn();
    turns += 1;
    assert.equal(available(core, id).name, "Atlas");
  }
  writeFileSync(join(home, "go"), "");
  await refreshed;
  assert.equal(staleOf(core, `project:${id}`), null);
});

test("the server's own section says when the first look is done", async (t) => {
  const { register, open } = setUp(t);
  register("Atlas");
  const core = open();
  const server = () => {
    const section = core.sections.get("server");
    assert.ok(section?.name === "server");
    return section.data;
  };
  assert.equal(server().ready, false);
  await core.refresh();
  assert.deepEqual({ ...server(), runId: "" }, { runId: "", version: "4.0.0", build: "0123456789ab", ready: true, startedAt: "2026-12-19T14:32:00.000Z" });
});

test("a core that closed asks nothing more", async (t) => {
  const { register, open, asked, behave } = setUp(t);
  const { id } = register("Atlas");
  behave(id, "hang");
  const core = open();
  await until(() => asked().length === 2, "the worker is busy");
  await core.close();
  t.mock.timers.tick(5 * MINUTE);
  for (let wait = 0; wait < 50; wait += 1) await turn();
  assert.equal(asked().length, 2);
  await core.close();
});
