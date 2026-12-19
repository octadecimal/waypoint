import { createPrivateKey, createPublicKey, generateKeyPairSync, type KeyObject, randomBytes, sign, verify } from "node:crypto";

import { proofText } from "../../shared/sign-in.ts";
import type { PrivateFolder } from "../private-folder/index.ts";

const FILE = "installation-key.pem";
/** The signature form that browsers use. P-256 is the curve that every supported browser has. */
const FORM = { dsaEncoding: "ieee-p1363" } as const;

/** 32 random bytes as text, for a ticket, a token, a challenge or a run ID. */
export function randomText(): string {
  return randomBytes(32).toString("base64url");
}

/** The key that shows which installation a server belongs to. */
export class Identity {
  readonly #key: KeyObject;

  constructor(key: KeyObject = generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey) {
    this.#key = key;
  }

  /** The public half, as the page keeps it. */
  get publicKey(): string {
    return createPublicKey(this.#key).export({ type: "spki", format: "der" }).toString("base64url");
  }

  prove(address: string, run: string, challenge: string): string {
    return sign("sha256", Buffer.from(proofText(address, run, challenge)), { key: this.#key, ...FORM }).toString("base64url");
  }

  /** Whether a server at an address signed this challenge with this installation's key. */
  proves(address: string, run: string, challenge: string, signature: string): boolean {
    const key = { key: createPublicKey(this.#key), ...FORM };
    return verify("sha256", Buffer.from(proofText(address, run, challenge)), key, Buffer.from(signature, "base64url"));
  }

  toPem(): string {
    return this.#key.export({ type: "pkcs8", format: "pem" }).toString();
  }
}

/** The installation's key, or null before the first server start. */
export function readIdentity(folder: PrivateFolder): Identity | null {
  const pem = folder.read(FILE);
  if (pem === null) return null;
  try {
    return new Identity(createPrivateKey(pem));
  } catch {
    // Making a new one here would sign out every paired phone without saying so.
    throw new Error(`${folder.file(FILE)} is damaged. Delete it to make a new key, which ends every sign-in.`);
  }
}

/** Makes the key when there is none. Only the server that holds the lock calls this, so two keys never compete. */
export function openIdentity(folder: PrivateFolder): Identity {
  const existing = readIdentity(folder);
  if (existing !== null) return existing;
  const identity = new Identity();
  folder.write(FILE, identity.toPem());
  return identity;
}
