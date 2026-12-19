import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { ActivityLog, isQuiet } from "../../server/activity/index.ts";
import { openDatabase } from "../../server/database/index.ts";
import { temporaryFolder } from "./git-fixture.ts";

const MINUTE = 60_000;
const minutes = (...values: number[]) => values.map((value) => value * MINUTE);

test("a task is quiet only after 15 minutes", () => {
  const often = minutes(0, 1, 2, 3);
  assert.equal(isQuiet(often, 18 * MINUTE), false);
  assert.equal(isQuiet(often, 18 * MINUTE + 1), true);
});

test("a task is quiet only after three times its median gap", () => {
  const slow = minutes(0, 2, 12, 22);
  assert.equal(isQuiet(slow, 52 * MINUTE), false);
  assert.equal(isQuiet(slow, 52 * MINUTE + 1), true);
  const even = minutes(0, 6, 12, 20, 28);
  assert.equal(isQuiet(even, 49 * MINUTE), false, "the median of 6, 6, 8 and 8 is 7");
  assert.equal(isQuiet(even, 49 * MINUTE + 1), true);
});

test("a task needs three earlier gaps", () => {
  assert.equal(isQuiet(minutes(0, 1, 2), 40 * MINUTE), false);
  assert.equal(isQuiet(minutes(0, 1, 2, 3), 40 * MINUTE), true);
  assert.equal(isQuiet([], MINUTE), false);
});

test("after an hour a task is no longer current, so it is not quiet", () => {
  const often = minutes(0, 1, 2, 3);
  assert.equal(isQuiet(often, 63 * MINUTE), true);
  assert.equal(isQuiet(often, 63 * MINUTE + 1), false);
});

const home = temporaryFolder();
let count = 0;
function setUp() {
  count += 1;
  const folder = join(home, String(count));
  mkdirSync(folder);
  const database = openDatabase(folder);
  return { database, folder, log: new ActivityLog(database) };
}
const report = (minute: number, attemptId = "attempt-1") => ({ taskId: "task-1", attemptId, at: minute * MINUTE });

test("reports are kept for each running attempt, across a restart of the server", () => {
  const { database, folder, log } = setUp();
  for (const minute of [0, 1, 1, 2]) log.record("atlas", [report(minute), report(minute, "attempt-2")]);
  database.close();
  const again = openDatabase(folder);
  const later = new ActivityLog(again);
  later.record("atlas", [report(3)]);
  assert.deepEqual(later.quietTasks("atlas", 20 * MINUTE), new Map([["task-1", 3 * MINUTE]]));
  later.record("atlas", [report(3, "attempt-2")]);
  assert.deepEqual(later.quietTasks("atlas", 20 * MINUTE), new Map(), "the attempt that ended is forgotten, and a new one starts over");
  again.close();
});

test("a look that finds nothing new writes nothing", () => {
  const { database, log } = setUp();
  let changes = 0;
  database.watch("activity", () => { changes += 1; });
  log.record("atlas", [report(0)]);
  log.record("atlas", [report(0)]);
  log.record("grove", []);
  assert.equal(changes, 1);
  database.close();
});

test("only the newest reports of an attempt are kept, and a project that left takes its own away", () => {
  const { database, log } = setUp();
  for (let minute = 0; minute < 50; minute += 1) log.record("atlas", [report(minute)]);
  log.record("grove", [report(1)]);
  const rows = () => database.read((sql) => sql.prepare("SELECT project, count(*) AS count, max(at) AS last FROM reports GROUP BY project").all().map((row) => ({ ...row })));
  assert.deepEqual(rows(), [{ project: "atlas", count: 20, last: 49 * MINUTE }, { project: "grove", count: 1, last: MINUTE }]);
  log.keepOnly(["grove"]);
  assert.deepEqual(rows().map(({ project }) => project), ["grove"]);
  database.close();
});
