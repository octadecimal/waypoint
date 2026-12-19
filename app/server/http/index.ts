import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";

import type { Log } from "../log/index.ts";
import type { Session } from "../sessions/index.ts";
import type { CleanStop } from "../stop/index.ts";
import { Problem } from "./problem.ts";

/** Which listener a route is on. A route that does not say so is for the PC only. */
export type Audience = "pc" | "pc-and-phone";

/**
 * What a request must show before its route runs.
 * - `session`: the token of a signed-in browser. A route that says nothing needs this.
 * - `command`: the key that only a command of the same person can read.
 * - `open`: nothing, for the two routes that a browser needs before it has a token.
 * - `page`: nothing, for the app's own files, which hold no data.
 */
export type Access = "session" | "command" | "open" | "page";

declare module "fastify" {
  interface FastifyContextConfig {
    access?: Access;
  }
  interface FastifyRequest {
    session: Session | null;
  }
}

interface Input<Body> {
  body: Body;
  request: FastifyRequest;
  reply: FastifyReply;
}
interface Description<Body> {
  method: "GET" | "POST" | "PUT" | "DELETE";
  path: `/api/${string}`;
  audience?: Audience;
  body: z.ZodType<Body>;
}

export interface Route {
  readonly method: Description<unknown>["method"];
  readonly path: string;
  readonly audience: Audience;
  readonly access: Access;
  readonly handle: (request: FastifyRequest, reply: FastifyReply) => unknown;
}

/** What an area gets from the server. The stop takes what the area must close. */
export interface AreaContext {
  readonly log: Log;
  readonly stop: CleanStop;
  readonly now: () => number;
}

/** One area of the server: its routes over its services. */
export interface Area {
  readonly routes: readonly Route[];
}
export type OpenArea = (context: AreaContext) => Area;

/** A route for signed-in browsers. Its handler gets a checked body and the session. */
export function route<Body>(
  description: Description<Body> & { handle: (input: Input<Body> & { session: Session }) => unknown },
): Route {
  return define(description, "session", (input) => {
    const { session } = input.request;
    if (session === null) throw new Error("A session route ran without a session.");
    return description.handle({ ...input, session });
  });
}

/** A route without a session. `open` is for proving and signing in, and `command` for Upshot's own commands. */
export function routeWithoutSession<Body>(
  description: Description<Body> & { access: "open" | "command"; handle: (input: Input<Body>) => unknown },
): Route {
  return define(description, description.access, description.handle);
}

/** The body of a GET request. */
export const noBody = z.undefined();
/** The body of a request that only says what to do. */
export const emptyBody = z.strictObject({});

function define<Body>(description: Description<Body>, access: Access, handle: (input: Input<Body>) => unknown): Route {
  const { method, path, audience = "pc", body } = description;
  return {
    method,
    path,
    audience,
    access,
    handle: (request, reply) => {
      const checked = body.safeParse(request.body);
      if (!checked.success) throw new Problem(400, "invalid-request", "The request is not in the form this server accepts.");
      return handle({ body: checked.data, request, reply });
    },
  };
}

/** Puts routes on a listener. The listener decides which audiences it serves by what it passes here. */
export function addRoutes(server: FastifyInstance, routes: readonly Route[]): void {
  for (const { method, path: url, access, handle } of routes) {
    server.route({ method, url, config: { access }, handler: async (request, reply) => handle(request, reply) });
  }
}

export { addChecks, refuseUnreadable } from "./checks.ts";
export { Problem } from "./problem.ts";
