import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { Worker } from "node:worker_threads";

import { writeManifest } from "../../build/manifest.ts";
import { buildNode } from "../../build/node.ts";
import { openDataCore } from "../../server/data/index.ts";
import { temporaryFolder } from "./git-fixture.ts";
import { openStore } from "./store-fixture.ts";

const folder = temporaryFolder();
const built = join(folder, "built");
mkdirSync(built);
await buildNode(built, []);
const { build } = writeManifest(built);
const workerFile = join(built, "worker.mjs");

test("the worker builds a project from a folder that holds only built files", async () => {
  const home = join(folder, "home");
  const { register, publish } = openStore(home);
  const { id } = register("Atlas");
  publish(id, "started", { note: "Backfilled 3 of 8 shards" });
  const core = openDataCore({ home, build, version: "4.0.0", workerFile });
  await core.refresh();
  const section = core.sections.get(`project:${id}`);
  const text = core.plan(id, "sync.md", { kind: "default" });
  await core.close();
  assert.ok(section !== undefined && "tasks" in section.data, JSON.stringify(section));
  assert.deepEqual(section.data.tasks.map(({ state, note }) => [state, note]), [["started", "Backfilled 3 of 8 shards"]]);
  assert.deepEqual(text?.blocks.map(({ type }) => type), ["heading", "paragraph", "heading", "paragraph"]);
});

test("a worker without a home folder says which build it is, and ends", async () => {
  const worker = new Worker(workerFile, { execArgv: [] });
  const messages: unknown[] = [];
  worker.on("message", (message) => { messages.push(message); });
  const { promise, resolve, reject } = Promise.withResolvers<number>();
  worker.on("exit", resolve).on("error", reject);
  assert.equal(await promise, 0);
  assert.deepEqual(messages, [{ type: "ready", build }]);
});

test("only the file with the 3.x libraries can start a program", () => {
  const files = readdirSync(built).filter((name) => readFileSync(join(built, name), "utf8").includes('child_process'));
  assert.deepEqual(files, ["library.mjs"]);
});
