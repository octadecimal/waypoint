import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";

import { z } from "zod";

import { readBuildInfo } from "../../server/build-info/index.ts";
import { randomText, readIdentity } from "../../server/identity/index.ts";
import { readRecord } from "../../server/instance/index.ts";
import { openPrivateFolder } from "../../server/private-folder/index.ts";
import { openBrowser, startServerProcess } from "../../server/programs/index.ts";
import { describeBuild } from "../../shared/build-info.ts";
import { proofSchema, sessionSchema, TICKET_NAME } from "../../shared/sign-in.ts";
import { type Command, type CommandContext, type CommandResult, failed, succeeded } from "../command/index.ts";
import { askLoopback, loopbackAddress, NoAnswer } from "../loopback/index.ts";

const START_DEADLINE = 15_000;
const STOP_DEADLINE = 6000;
const LOOK_AGAIN = 100;
/** A server that stops keeps the lock for a moment after its port closed, so a refused start is tried again. */
const START_AGAIN = 1000;
const LOCK_HELD = 3;

/** This person's server, after it proved itself. Only then may it get the key that commands use. */
interface Server {
  address: string;
  pid: number;
  get(path: CommandPath): Promise<unknown>;
  tell(path: CommandPath): Promise<unknown>;
}
type CommandPath = `/api/command/${string}`;
type Found = { state: "running"; server: Server } | { state: "stopped" } | { state: "stranger" | "silent"; address: string; pid: number };

/** `upshot dashboard next`, `next status`, `next stop` and `next sign-out`. */
export const nextCommand: Command = (args, context) => {
  switch (args.join(" ")) {
    case "": return open(context, openBrowser);
    case "--no-open": return open(context, () => Promise.resolve(false));
    case "status": return status(context);
    case "stop": return stop(context);
    case "sign-out": return signOut(context);
    default: return null;
  }
};

async function open(context: CommandContext, show: typeof openBrowser): Promise<CommandResult> {
  const server = await findOrStart(context);
  if (typeof server === "string") return failed(server);
  const { ticket } = z.object({ ticket: z.string() }).parse(await server.tell("/api/command/ticket"));
  const link = `${server.address}/#${TICKET_NAME}=${ticket}`;
  const opened = await show(link, openPrivateFolder(context.home, { create: true }).emptyFolder());
  const about = `${describeBuild(readBuildInfo(context.folder))} runs at ${server.address}/`;
  return succeeded(opened
    ? `${about}\nIt is open in your browser.`
    : `${about}\nOpen this link within 30 seconds. It works once:\n${link}`);
}

async function status({ home }: CommandContext): Promise<CommandResult> {
  const found = await findServer(home);
  if (found.state !== "running") return notRunning(found);
  const info = sessionSchema.parse(await found.server.get("/api/command/status"));
  const preview = info.ready ? "" : ", a preview";
  return succeeded(`Upshot dashboard ${info.version} (build ${info.build}${preview}) runs at ${found.server.address}/ as process ${String(found.server.pid)}.`);
}

async function stop({ home }: CommandContext): Promise<CommandResult> {
  const found = await findServer(home);
  if (found.state !== "running") return notRunning(found);
  await found.server.tell("/api/command/stop");
  // The server clears its run from the record last, once everything is closed.
  const stopped = await waitFor(STOP_DEADLINE, () => Promise.resolve(hasRun(home) ? null : true));
  return stopped === null
    ? failed(`The dashboard's server was asked to stop and has not yet. It is process ${String(found.server.pid)}.`)
    : succeeded("The dashboard's server stopped. Every sign-in on this PC ended with it.");
}

function hasRun(home: string): boolean {
  const folder = openPrivateFolder(home, { create: false });
  return folder !== null && (readRecord(folder)?.run ?? null) !== null;
}

async function signOut({ home }: CommandContext): Promise<CommandResult> {
  const found = await findServer(home);
  if (found.state !== "running") return notRunning(found);
  const { ended } = z.object({ ended: z.int() }).parse(await found.server.tell("/api/command/sign-out"));
  return succeeded(`Signed out of ${String(ended)} browser ${ended === 1 ? "session" : "sessions"}.`);
}

function notRunning(found: Exclude<Found, { state: "running" }>): CommandResult {
  switch (found.state) {
    case "stopped": return succeeded("The dashboard's server is not running.");
    case "stranger": return succeeded(`The dashboard's server is not running. Another program answers at ${found.address}/, so do not use that address.`);
    case "silent": return failed(noAnswerFrom(found));
  }
}

function noAnswerFrom({ address, pid }: { address: string; pid: number }): string {
  return `Something holds ${address}/ and does not answer. The dashboard's server was process ${String(pid)}. End it if it still runs, then try again.`;
}

/** Looks for this person's server, and makes whatever is at its address prove that it is the one. */
async function findServer(home: string): Promise<Found> {
  const folder = openPrivateFolder(home, { create: false });
  const record = folder === null ? null : readRecord(folder);
  const identity = folder === null ? null : readIdentity(folder);
  if (record === null || record.run === null || identity === null) return { state: "stopped" };
  const { port, run: { id, pid, control } } = record;
  const address = loopbackAddress(port);
  const challenge = randomText();
  try {
    const proof = proofSchema.safeParse((await askLoopback(port, "POST", "/api/proof", { body: { challenge } })).body);
    const proven = proof.success && proof.data.run === id && identity.proves(address, id, challenge, proof.data.signature);
    if (!proven) return { state: "stranger", address, pid };
  } catch (error) {
    if (error instanceof NoAnswer) return error.listening ? { state: "silent", address, pid } : { state: "stopped" };
    throw error;
  }
  const ask = async (method: "GET" | "POST", path: CommandPath) => {
    const { status: code, body } = await askLoopback(port, method, path, {
      authorization: `Upshot-Command ${control}`, ...(method === "POST" ? { body: {} } : {}),
    });
    if (code !== 200) throw new Error(`The dashboard's server refused ${path} with status ${String(code)}.`);
    return body;
  };
  return { state: "running", server: { address, pid, get: (path) => ask("GET", path), tell: (path) => ask("POST", path) } };
}

/** The running server, started first when there is none, or a message that says why there is not one. */
async function findOrStart({ home, folder }: CommandContext): Promise<Server | string> {
  const found = await findServer(home);
  if (found.state === "running") return found.server;
  const own = openPrivateFolder(home, { create: true });
  const start = () => ({ at: performance.now(), process: startServerProcess(join(folder, "serve.mjs"), own.emptyFolder()) });
  let started = start();
  // Another command may start one at the same moment. Whichever gets the lock serves both.
  let last: Found = found;
  const server = await waitFor(START_DEADLINE, async () => {
    last = await findServer(home);
    if (last.state === "running") return last.server;
    const code = started.process.exitCode();
    if (code === LOCK_HELD && last.state === "stopped" && performance.now() - started.at >= START_AGAIN) started = start();
    return code === undefined || code === LOCK_HELD ? null : "failed";
  });
  if (server !== null && server !== "failed") return server;
  if (server === null && last.state === "silent") return noAnswerFrom(last);
  return `The dashboard's server did not start. Its log is ${own.file("server.log")}`;
}

/** Asks again until there is a result, or gives null when the deadline passed. */
async function waitFor<Result>(deadline: number, look: () => Promise<Result | null>): Promise<Result | null> {
  const end = performance.now() + deadline;
  for (;;) {
    const result = await look();
    if (result !== null) return result;
    if (performance.now() >= end) return null;
    await pause(LOOK_AGAIN);
  }
}
