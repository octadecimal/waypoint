import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import { z } from "zod";

import { readObservations } from "../../../tools/dashboard/observations.mjs";
import { openRegistry } from "../../../tools/dashboard/registry.mjs";
import { buildDashboardInsights, buildDashboardSnapshot } from "../../../tools/dashboard/snapshot.mjs";

const home = realpathSync.native(mkdtempSync(join(tmpdir(), "upshot-library-")));
after(() => { rmSync(home, { recursive: true, force: true }); });
const root = join(home, "atlas");
mkdirSync(root);
execFileSync("git", ["init", "-q", root]);
const registry = openRegistry(home);
const project = z.object({ id: z.string(), name: z.string(), path: z.string() }).parse(registry.register(root, "Atlas"));
const COMMAND = join(import.meta.dirname, "..", "..", "..", "tools", "upshot.mjs");

function publish(run: string, ...options: string[]) {
  return spawnSync(
    process.execPath,
    [COMMAND, "dashboard", "publish", "--project", project.id, "--run", run, "--id", "backfill", "--attempt", "a1", "--state", "started", ...options],
    { encoding: "utf8", env: { ...process.env, HOME: home, USERPROFILE: home } },
  );
}

function stored(run: string): unknown {
  const file: unknown = JSON.parse(readFileSync(join(home, ".upshot-dashboard", "observations", project.id, `${run}.json`), "utf8"));
  return z.object({ assignments: z.tuple([z.unknown()]) }).parse(file).assignments[0];
}

function tasks(options?: { taskDetails: boolean }): unknown {
  const now = Date.now();
  const snapshot: unknown = buildDashboardSnapshot([project], readObservations(registry.store, [project], now), project.id, now, options);
  return z.object({ projects: z.tuple([z.object({ tasks: z.array(z.unknown()) })]) }).parse(snapshot).projects[0].tasks;
}

test("publish keeps a note with the time of its report, and a later report without one leaves both", () => {
  const run = randomUUID();
  const at = Date.now() - 60_000;
  assert.equal(publish(run, "--note", "Backfilled 3 of 8 shards", "--observed-at", String(at)).status, 0);
  assert.equal(publish(run).status, 0);
  const record = z.object({ note: z.string(), noteAt: z.number(), observedAt: z.number() }).parse(stored(run));
  assert.equal(record.note, "Backfilled 3 of 8 shards");
  assert.equal(record.noteAt, at);
  assert.ok(record.observedAt > at);
  assert.equal(publish(run, "--note", "Backfilled 4 of 8 shards").status, 0);
  assert.equal(z.object({ note: z.string() }).parse(stored(run)).note, "Backfilled 4 of 8 shards");
});

for (const [label, note] of [["121 characters", "x".repeat(121)], ["a control character", "one\ttwo"], ["nothing", " "]] as const) {
  test(`publish refuses a note of ${label}`, () => {
    const result = publish(randomUUID(), "--note", note);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /^Invalid --note/);
  });
}

test("a snapshot identifies its tasks and their notes only when asked", () => {
  const details = { id: z.literal("backfill"), attemptId: z.literal("a1"), note: z.string(), noteAt: z.iso.datetime() };
  const [plain] = z.array(z.record(z.string(), z.unknown())).parse(tasks());
  assert.ok(plain !== undefined);
  for (const name of Object.keys(details)) assert.equal(name in plain, false, name);
  z.tuple([z.object(details)]).parse(tasks({ taskDetails: true }));
});

test("a snapshot takes its build details from the caller", () => {
  const snapshot = buildDashboardSnapshot([], null, undefined, 1, { buildInfo: { upshotVersion: "4.0.0", buildHash: "0123456789abcdef" } });
  assert.equal(snapshot.upshotVersion, "4.0.0");
  assert.equal(snapshot.buildHash, "0123456789abcdef");
});

test("insights take their learning store from the caller", async () => {
  const opened: string[] = [];
  const openLearningStore = (folder: string) => {
    opened.push(folder);
    return { inspect: () => ({ enabled: true, chosen: true, outcomes: [] }) };
  };
  const { learning } = await buildDashboardInsights([], home, 1, { openLearningStore });
  assert.deepEqual([opened, learning.enabled, learning.error], [[home], true, null]);
});
