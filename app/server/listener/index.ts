import { homedir } from "node:os";

import Fastify, { type FastifyInstance } from "fastify";

import { proofRequestSchema, signInRequestSchema } from "../../shared/sign-in.ts";
import { readBuildInfo } from "../build-info/index.ts";
import { openDevices } from "../devices/index.ts";
import { addChecks, addRoutes, type Area, type AreaContext, emptyBody, noBody, type OpenArea, Problem, route, routeWithoutSession, refuseUnreadable } from "../http/index.ts";
import { Identity, openIdentity, randomText } from "../identity/index.ts";
import { openInbox } from "../inbox/index.ts";
import { listenOnFreePort, readRecord, takeLock, writeRecord } from "../instance/index.ts";
import { codeOf, type Log, noLog, openLog } from "../log/index.ts";
import { addPages } from "../pages/index.ts";
import { openPrivateFolder } from "../private-folder/index.ts";
import { openQuota } from "../quota/index.ts";
import { PcSessions } from "../sessions/index.ts";
import { openSettings } from "../settings/index.ts";
import { openStartup } from "../startup/index.ts";
import { CleanStop } from "../stop/index.ts";

const HOST = "127.0.0.1";
const BODY_LIMIT = 64 * 1024;
const REQUEST_DEADLINE = 30_000;
/** Each later slice fills the module of its own area, and none of them edits this list. */
const AREAS: readonly OpenArea[] = [openQuota, openInbox, openSettings, openStartup, openDevices];

interface Parts extends AreaContext {
  /** The folder that holds the built files. */
  folder: string;
  identity: Identity;
  sessions: PcSessions;
  /** Names this run of the server. A page that meets another one starts over. */
  run: string;
  control: string;
  stopServer: () => void;
}

/** The PC listener, with its checks ahead of every route. `startServer` is what a command runs. */
export function createServer(changes: Partial<Parts> = {}): FastifyInstance {
  const parts: Parts = {
    folder: import.meta.dirname,
    identity: new Identity(),
    sessions: new PcSessions(),
    run: randomText(),
    control: randomText(),
    log: noLog,
    stop: new CleanStop(),
    now: Date.now,
    stopServer: () => undefined,
    ...changes,
  };
  const info = readBuildInfo(parts.folder);
  const address = (): string | null => {
    const [listening] = server.addresses();
    return typeof listening === "object" ? `http://${HOST}:${String(listening.port)}` : null;
  };
  const server: FastifyInstance = Fastify({
    logger: false,
    bodyLimit: BODY_LIMIT,
    requestTimeout: REQUEST_DEADLINE,
    exposeHeadRoutes: false,
    frameworkErrors: (error, request, reply) => { refuseUnreadable(error, request, reply, { address, log: parts.log }); },
  });
  const sendPage = addPages(server, parts.folder, info);
  addChecks(server, { address, sessions: parts.sessions, control: parts.control, sendPage, log: parts.log });
  const areas = AREAS.map((open) => open(parts));
  addRoutes(server, [signIn(parts, address, info), ...areas].flatMap(({ routes }) => routes));
  return server;
}

/** Proof, sign-in and sign-out for the page, and what Upshot's commands ask of a running server. */
function signIn(parts: Parts, address: () => string | null, { build, version, ready }: ReturnType<typeof readBuildInfo>): Area {
  const { identity, sessions, run, log } = parts;
  return {
    routes: [
      routeWithoutSession({
        method: "POST", path: "/api/proof", access: "open", audience: "pc-and-phone", body: proofRequestSchema,
        handle: ({ body }) => ({ run, signature: identity.prove(address() ?? "", run, body.challenge) }),
      }),
      routeWithoutSession({
        method: "POST", path: "/api/sign-in", access: "open", body: signInRequestSchema,
        handle: ({ body }) => {
          const token = sessions.trade(body.ticket);
          if (token === null) throw new Problem(401, "ticket-refused", "This sign-in link was already used, or it is too old.");
          log("signed-in");
          return { token, publicKey: identity.publicKey };
        },
      }),
      route({
        method: "GET", path: "/api/session", body: noBody,
        handle: () => ({ build, version, ready }),
      }),
      route({
        method: "POST", path: "/api/sign-out", body: emptyBody,
        handle: ({ session }) => {
          session.signOut();
          return {};
        },
      }),
      routeWithoutSession({
        method: "GET", path: "/api/command/status", access: "command", body: noBody,
        handle: () => ({ build, version, ready }),
      }),
      routeWithoutSession({
        method: "POST", path: "/api/command/ticket", access: "command", body: emptyBody,
        handle: () => ({ ticket: sessions.createTicket() }),
      }),
      routeWithoutSession({
        method: "POST", path: "/api/command/sign-out", access: "command", body: emptyBody,
        handle: () => ({ ended: sessions.endAll() }),
      }),
      routeWithoutSession({
        method: "POST", path: "/api/command/stop", access: "command", body: emptyBody,
        handle: () => {
          parts.stopServer();
          return {};
        },
      }),
    ],
  };
}

export interface StartOptions {
  home?: string;
  folder?: string;
  now?: () => number;
  pickPort?: () => number;
}

export interface RunningServer {
  readonly server: FastifyInstance;
  readonly address: string;
  /** Starts a clean stop. Asking again returns the same one. */
  readonly stop: () => Promise<void>;
  /** Resolves once everything is closed and another server may start. */
  readonly stopped: Promise<unknown>;
  readonly log: Log;
}

/** Starts this person's one server. `null` means that one already runs, or is still stopping. */
export async function startServer(options: StartOptions = {}): Promise<RunningServer | null> {
  const folder = openPrivateFolder(options.home ?? homedir(), { create: true });
  const log = openLog(folder);
  const release = takeLock(folder);
  if (release === null) {
    log("already-running");
    return null;
  }
  try {
    const saved = readRecord(folder)?.port ?? null;
    const now = options.now ?? Date.now;
    const [run, control, stop] = [randomText(), randomText(), new CleanStop()];
    const stopped = Promise.withResolvers<undefined>();
    let stopping: Promise<void> | undefined;
    const server = createServer({
      ...(options.folder === undefined ? {} : { folder: options.folder }),
      identity: openIdentity(folder), sessions: new PcSessions(now), run, control, log, stop, now,
      stopServer: () => { void stopOnce(); },
    });
    const port = await listenOnFreePort((candidate) => server.listen({ host: HOST, port: candidate }), saved, options.pickPort);
    const finish = async () => {
      try {
        await stop.run(server);
        writeRecord(folder, { port, run: null });
        log("stopped");
      } finally {
        release();
        stopped.resolve(undefined);
      }
    };
    const stopOnce = () => stopping ??= finish();
    writeRecord(folder, { port, run: { id: run, pid: process.pid, control } });
    log(saved !== null && saved !== port ? "started-on-another-port" : "started");
    return { server, address: `http://${HOST}:${String(port)}`, stop: stopOnce, stopped: stopped.promise, log };
  } catch (error) {
    log("start-failed", { code: codeOf(error) });
    release();
    throw error;
  }
}
