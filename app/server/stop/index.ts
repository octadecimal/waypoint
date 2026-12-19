import type { FastifyInstance } from "fastify";

/** What a stop closes, in this order. Requests finish after the streams, because an open stream is a request. */
export type StopStage = "streams" | "writes" | "database";

/** How long each step may take. Together they stay below the five seconds that a stop may take. */
const STEP_LIMITS = { streams: 1000, requests: 2000, writes: 1000, database: 500 };

interface Closer {
  readonly stage: StopStage;
  readonly close: () => void | Promise<void>;
}

/** The things to close when the server stops. Each area adds its own. */
export class CleanStop {
  readonly #closers: Closer[] = [];
  #stopping = false;

  /** Adds something to close. Returns what takes it out again, for something that closed by itself. */
  add(stage: StopStage, close: Closer["close"]): () => void {
    const closer = { stage, close };
    if (this.#stopping) void settled(close);
    else this.#closers.push(closer);
    return () => {
      const index = this.#closers.indexOf(closer);
      if (index >= 0) this.#closers.splice(index, 1);
    };
  }

  /** Closes everything in order. A step that fails or takes too long does not keep the next one from running. */
  async run(server: FastifyInstance): Promise<void> {
    this.#stopping = true;
    await this.#close("streams");
    await within(STEP_LIMITS.requests, [settled(() => server.close())]);
    server.server.closeAllConnections();
    await this.#close("writes");
    await this.#close("database");
  }

  async #close(stage: StopStage): Promise<void> {
    const closers = this.#closers.filter((closer) => closer.stage === stage);
    await within(STEP_LIMITS[stage], closers.map(({ close }) => settled(close)));
  }
}

async function settled(close: Closer["close"]): Promise<void> {
  try {
    await close();
  } catch {
    // The stop goes on. What failed to close ends with the process.
  }
}

async function within(limit: number, work: Promise<void>[]): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<void>((resolve) => { timer = setTimeout(resolve, limit); });
  await Promise.race([Promise.all(work), deadline]);
  clearTimeout(timer);
}
