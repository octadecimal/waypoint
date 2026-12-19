import { Worker } from "node:worker_threads";

import { type BuiltProject, builtProjectSchema, messageSchema, type Request, type Scan, scanSchema } from "../protocol/index.ts";

const DEADLINE_MS = 30_000;

/** Why there is no answer. `error` means that the worker runs and could not build this. */
export type NoAnswerReason = "timeout" | "crash" | "error";

export class NoAnswer extends Error {
  readonly reason: NoAnswerReason;

  constructor(reason: NoAnswerReason) {
    super(`The snapshot worker gave no answer: ${reason}.`);
    this.name = "NoAnswer";
    this.reason = reason;
  }
}

interface Waiting {
  number: number;
  settle: (result: { answer: unknown } | { reason: NoAnswerReason }) => void;
}

/** Asks the snapshot worker one question at a time, and replaces a worker that crashes or takes too long. */
export class SnapshotClient {
  readonly #file: string;
  readonly #home: string;
  #worker: Worker | null = null;
  #waiting: Waiting | null = null;
  #number = 0;
  #closed = false;

  constructor(file: string, home: string) {
    this.#file = file;
    this.#home = home;
  }

  async scan(now: number): Promise<Scan> {
    return scanSchema.parse(await this.#ask({ ask: "scan", now }));
  }

  async project(request: Omit<Extract<Request, { ask: "project" }>, "ask">): Promise<BuiltProject> {
    return builtProjectSchema.parse(await this.#ask({ ask: "project", ...request }));
  }

  /** Ends the worker. A question that is still open gets no answer. */
  async close(): Promise<void> {
    const worker = this.#worker;
    this.#closed = true;
    this.#give({ reason: "crash" });
    this.#worker = null;
    await worker?.terminate();
  }

  async #ask(request: Request): Promise<unknown> {
    if (this.#closed) throw new NoAnswer("crash");
    if (this.#waiting !== null) throw new Error("Ask one question at a time.");
    const worker = this.#worker ??= this.#start();
    const number = this.#number += 1;
    const { promise, resolve } = Promise.withResolvers<Parameters<Waiting["settle"]>[0]>();
    this.#waiting = { number, settle: resolve };
    const deadline = setTimeout(() => { this.#replace(worker, "timeout"); }, DEADLINE_MS);
    worker.postMessage({ number, request });
    const result = await promise;
    clearTimeout(deadline);
    if ("reason" in result) throw new NoAnswer(result.reason);
    return result.answer;
  }

  #start(): Worker {
    const worker = new Worker(this.#file, { workerData: { home: this.#home }, execArgv: [] });
    worker.unref();
    worker.on("message", (value: unknown) => {
      const message = messageSchema.parse(value);
      if (message.type === "ready" || message.number !== this.#waiting?.number) return;
      this.#give(message.type === "answer" ? { answer: message.answer } : { reason: "error" });
    });
    worker.on("error", () => { this.#replace(worker, "crash"); });
    worker.on("exit", () => { this.#replace(worker, "crash"); });
    return worker;
  }

  /** Gives up on a worker. The next question starts a new one. */
  #replace(worker: Worker, reason: NoAnswerReason): void {
    if (worker !== this.#worker) return;
    this.#worker = null;
    // A worker that waits for a program ends only when that program does, so nothing waits for the end here.
    void worker.terminate();
    this.#give({ reason });
  }

  #give(result: Parameters<Waiting["settle"]>[0]): void {
    this.#waiting?.settle(result);
    this.#waiting = null;
  }
}
