import { z } from "zod";

import { problemSchema, proofSchema, proofText, randomTextSchema, SIGNED_OUT, signInSchema, TICKET_NAME } from "../../shared/sign-in.ts";

/** Everything that the page saves starts with this, so that a sign-out can delete all of it. */
const SAVED = "upshot.";
const SIGN_IN = `${SAVED}sign-in`;
const DEADLINE = 10_000;

/** Why a request gave no result. The page shows the first four in place of the app. */
export type Reason = "sign-in-needed" | "signed-out" | "different-server" | "unreachable" | "refused";

export class ConnectionProblem extends Error {
  readonly reason: Reason;
  /** The server's code for a refusal that the screen itself handles. */
  readonly code: string;

  constructor(reason: Reason, code: string = reason, message = "The dashboard's server could not be used.") {
    super(message);
    this.reason = reason;
    this.code = code;
  }
}

type SignIn = z.infer<typeof signInSchema>;

/** Takes the ticket out of the address at once, so that it is in no bookmark, history entry or copied link. */
export function takeTicket(): string | null {
  const ticket = new URLSearchParams(location.hash.slice(1)).get(TICKET_NAME);
  if (ticket === null) return null;
  history.replaceState(null, "", location.pathname + location.search);
  return randomTextSchema.safeParse(ticket).data ?? null;
}

/** Trades a ticket for the token that this browser keeps. The command proved the server just before it opened the page. */
export async function signIn(ticket: string): Promise<void> {
  const answer = signInSchema.parse(await readAnswer(await send("POST", "/api/sign-in", { ticket })));
  localStorage.setItem(SIGN_IN, JSON.stringify(answer));
}

export function isSignedIn(): boolean {
  return savedSignIn() !== null;
}

/** Calls back when another tab of this browser signs in or out. */
export function onSignInChange(changed: () => void): () => void {
  const listen = (event: StorageEvent) => { if (event.key === SIGN_IN || event.key === null) changed(); };
  addEventListener("storage", listen);
  return () => { removeEventListener("storage", listen); };
}

/** Ends the session on the server when it can be reached, and deletes what this browser saved either way. */
export async function signOut(): Promise<void> {
  try {
    await ask("POST", "/api/sign-out", z.object({}), {});
  } catch {
    // The token is gone from this browser below. Nobody else has it, and it ends with the server.
  }
  deleteSaved();
}

/**
 * Asks the server something. Before the token or any text leaves the page, the server proves each time that it
 * is the one the person signed in to: another program may have taken its port since the last request.
 */
export async function ask<Result>(method: "GET" | "POST", path: `/api/${string}`, schema: z.ZodType<Result>, body?: object): Promise<Result> {
  const saved = savedSignIn();
  if (saved === null) throw new ConnectionProblem("sign-in-needed");
  await prove(saved);
  const response = await send(method, path, body, saved.token);
  if (response.status !== 401) return schema.parse(await readAnswer(response));
  const code = problemSchema.safeParse(await response.json().catch(() => null)).data?.error.code;
  if (code === SIGNED_OUT) {
    // Another tab or the command may have signed in again since this request started.
    if (savedSignIn()?.token === saved.token) deleteSaved();
    throw new ConnectionProblem("signed-out");
  }
  if (savedSignIn()?.token === saved.token) localStorage.removeItem(SIGN_IN);
  throw new ConnectionProblem("sign-in-needed");
}

function savedSignIn(): SignIn | null {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(SIGN_IN) ?? "null");
    return signInSchema.safeParse(saved).data ?? null;
  } catch {
    return null;
  }
}

function deleteSaved(): void {
  for (const name of Object.keys(localStorage)) if (name.startsWith(SAVED)) localStorage.removeItem(name);
}

async function prove({ publicKey }: SignIn): Promise<void> {
  const challenge = toText(crypto.getRandomValues(new Uint8Array(32)));
  const response = await send("POST", "/api/proof", { challenge });
  // The server answers this while it stops.
  if (response.status === 503) throw new ConnectionProblem("unreachable");
  const answer = proofSchema.safeParse(await response.json().catch(() => null));
  if (!answer.success) throw new ConnectionProblem("different-server");
  const text = new TextEncoder().encode(proofText(location.origin, answer.data.run, challenge));
  const algorithm = { name: "ECDSA", namedCurve: "P-256", hash: "SHA-256" };
  const proven = await crypto.subtle.importKey("spki", toBytes(publicKey), algorithm, false, ["verify"])
    .then((key) => crypto.subtle.verify(algorithm, key, toBytes(answer.data.signature), text))
    .catch(() => false);
  if (!proven) throw new ConnectionProblem("different-server");
}

async function send(method: "GET" | "POST", path: string, body?: object, token?: string): Promise<Response> {
  try {
    return await fetch(path, {
      method,
      headers: {
        ...(body === undefined ? {} : { "content-type": "application/json" }),
        ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      cache: "no-store", credentials: "omit", redirect: "error", signal: AbortSignal.timeout(DEADLINE),
    });
  } catch {
    throw new ConnectionProblem("unreachable");
  }
}

/** The body of an answer, or the server's reason for refusing. */
async function readAnswer(response: Response): Promise<unknown> {
  const body: unknown = await response.json().catch(() => null);
  if (response.ok) return body;
  const problem = problemSchema.safeParse(body).data?.error;
  throw new ConnectionProblem("refused", problem?.code, problem?.message);
}

function toText(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

function toBytes(text: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(text.replaceAll("-", "+").replaceAll("_", "/")), (character) => character.charCodeAt(0));
}
