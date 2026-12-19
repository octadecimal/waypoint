import { request } from "node:http";

const HOST = "127.0.0.1";
const DEADLINE = 3000;
const ANSWER_LIMIT = 64 * 1024;

export interface Answer {
  status: number;
  /** The parsed body, or null when it is not JSON. */
  body: unknown;
}

/** Why there is no answer: nothing listens there, or something does and stays silent. */
export class NoAnswer extends Error {
  readonly listening: boolean;

  constructor(listening: boolean) {
    super("The dashboard's server did not answer.");
    this.listening = listening;
  }
}

export function loopbackAddress(port: number): string {
  return `http://${HOST}:${String(port)}`;
}

/**
 * Asks a server on this machine. This is the only call that a command can make, and it takes a port and no
 * host, so it cannot leave the machine. It follows no redirect.
 */
export function askLoopback(port: number, method: "GET" | "POST", path: `/api/${string}`, options: { body?: object; authorization?: string } = {}): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const payload = options.body === undefined ? undefined : JSON.stringify(options.body);
    const call = request({
      host: HOST, port, method, path, agent: false, signal: AbortSignal.timeout(DEADLINE),
      headers: {
        origin: loopbackAddress(port),
        ...(payload === undefined ? {} : { "content-type": "application/json", "content-length": Buffer.byteLength(payload) }),
        ...(options.authorization === undefined ? {} : { authorization: options.authorization }),
      },
    });
    call.once("error", (error) => { reject(new NoAnswer(!("code" in error && error.code === "ECONNREFUSED"))); });
    call.once("response", (response) => {
      const parts: Buffer[] = [];
      let size = 0;
      response.on("data", (part: Buffer) => {
        size += part.length;
        if (size > ANSWER_LIMIT) call.destroy(new Error("The answer is too long."));
        else parts.push(part);
      });
      response.once("error", () => { reject(new NoAnswer(true)); });
      response.once("end", () => { resolve({ status: response.statusCode ?? 0, body: parse(Buffer.concat(parts).toString("utf8")) }); });
    });
    call.end(payload);
  });
}

function parse(text: string): unknown {
  try {
    const body: unknown = JSON.parse(text);
    return body;
  } catch {
    return null;
  }
}
