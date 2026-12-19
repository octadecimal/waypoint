import { z } from "zod";

/** 32 random bytes in base64url: a ticket, a token, a challenge or a run ID. */
export const randomTextSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const base64url = z.string().regex(/^[A-Za-z0-9_-]{1,512}$/);

/** The name of the sign-in ticket in the address fragment, which a browser never sends. */
export const TICKET_NAME = "ticket";

export const proofRequestSchema = z.strictObject({ challenge: randomTextSchema });
export const proofSchema = z.object({ run: randomTextSchema, signature: base64url });

/**
 * What a server signs to prove which installation it belongs to. It names the address, so a program on
 * another port cannot pass on a proof that it got from the real server.
 */
export function proofText(address: string, run: string, challenge: string): string {
  return `upshot dashboard proof 1\n${address}\n${run}\n${challenge}`;
}

export const signInRequestSchema = z.strictObject({ ticket: randomTextSchema });
export const signInSchema = z.object({ token: randomTextSchema, publicKey: base64url });

/** What a signed-in page learns about its server. */
export const sessionSchema = z.object({ build: z.string(), version: z.string(), ready: z.boolean() });

export const problemSchema = z.object({ error: z.object({ code: z.string(), message: z.string() }) });

/**
 * Why a token was refused. `signed-out` means that the person ended the session, so the page also deletes
 * what it saved for them. `session-ended` covers everything else, and drafts stay.
 */
export const SESSION_ENDED = "session-ended";
export const SIGNED_OUT = "signed-out";
