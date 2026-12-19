import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parentPort, workerData } from "node:worker_threads";

import { answer } from "../../server/builder/index.ts";
import { questionSchema, workerDataSchema } from "../../server/protocol/index.ts";

/*
 * A snapshot worker that does what `<home>/behavior` says for one project, or for every scan:
 * `<project or "scan"> hang|crash|fail|wait`. A worker that waits goes on when `<home>/go` is there. Each
 * question adds its subject to `<home>/asked`.
 */
const { home } = workerDataSchema.parse(workerData);
const forever = new Int32Array(new SharedArrayBuffer(4));

parentPort?.on("message", (message: unknown) => {
  const { number, request } = questionSchema.parse(message);
  const file = join(home, "behavior");
  const [subject, behavior] = existsSync(file) ? readFileSync(file, "utf8").split(" ") : [];
  const asked = request.ask === "scan" ? "scan" : request.id;
  appendFileSync(join(home, "asked"), `${asked}\n`);
  if (subject === asked) {
    if (behavior === "hang") Atomics.wait(forever, 0, 0);
    if (behavior === "crash") process.exit(1);
    while (behavior === "wait" && !existsSync(join(home, "go"))) Atomics.wait(forever, 0, 0, 5);
    if (behavior === "fail") {
      parentPort?.postMessage({ type: "failed", number });
      return;
    }
  }
  parentPort?.postMessage({ type: "answer", number, answer: answer(home, request) });
});
