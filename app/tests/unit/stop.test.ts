import assert from "node:assert/strict";
import { test } from "node:test";

import Fastify from "fastify";

import { CleanStop } from "../../server/stop/index.ts";

/** Lets every promise that can settle do so. */
const settle = () => new Promise<void>((resolve) => { setImmediate(resolve); });

test("a stop closes streams, finishes requests, then writes, then the database", async () => {
  const order: string[] = [];
  const server = Fastify();
  server.addHook("onClose", () => { order.push("requests"); });
  const stop = new CleanStop();
  stop.add("database", () => { order.push("database"); });
  stop.add("writes", async () => { await settle(); order.push("writes"); });
  stop.add("streams", () => { order.push("streams"); });
  stop.add("streams", () => { throw new Error("one that fails"); });
  await stop.run(server);
  assert.deepEqual(order, ["streams", "requests", "writes", "database"]);
});

test("what hangs does not keep the database open, and a stop takes less than five seconds", async (context) => {
  context.mock.timers.enable({ apis: ["setTimeout"] });
  const never = () => new Promise<void>(() => undefined);
  const reached: string[] = [];
  const server = Fastify();
  server.addHook("onClose", never);
  const stop = new CleanStop();
  stop.add("streams", never);
  stop.add("writes", never);
  stop.add("database", () => { reached.push("database"); return never(); });
  const running = stop.run(server).then(() => { reached.push("stopped"); });
  for (let waited = 0; waited < 4900; waited += 100) {
    await settle();
    context.mock.timers.tick(100);
  }
  await settle();
  assert.deepEqual(reached, ["database", "stopped"]);
  await running;
});

test("something added while the server stops is closed at once", async () => {
  const stop = new CleanStop();
  await stop.run(Fastify());
  const closed: string[] = [];
  stop.add("streams", () => { closed.push("late stream"); });
  assert.deepEqual(closed, ["late stream"]);
});
