import { parentPort, workerData } from "node:worker_threads";

import { readBuildInfo } from "./build-info/index.ts";
import { answer } from "./builder/index.ts";
import { type Message, questionSchema, workerDataSchema } from "./protocol/index.ts";

/*
 * Builds snapshots beside the server, because the 3.x libraries wait for Git. It says that it started, and then
 * answers one question after another. Without a home folder there is nothing to ask, so it ends.
 */
const send = (message: Message) => { parentPort?.postMessage(message); };
const started = workerDataSchema.safeParse(workerData);
if (started.success) {
  parentPort?.on("message", (message: unknown) => {
    const { number, request } = questionSchema.parse(message);
    try {
      send({ type: "answer", number, answer: answer(started.data.home, request) });
    } catch {
      // An error's text can hold a path, so it stays here.
      send({ type: "failed", number });
    }
  });
}
send({ type: "ready", build: readBuildInfo(import.meta.dirname).build });
