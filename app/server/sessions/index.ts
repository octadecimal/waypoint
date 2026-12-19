import { createHash } from "node:crypto";

import { SESSION_ENDED, SIGNED_OUT } from "../../shared/sign-in.ts";
import { randomText } from "../identity/index.ts";

const TICKET_LIFE = 30 * 1000;
const SESSION_LIFE = 30 * 24 * 60 * 60 * 1000;
const MOST_SESSIONS = 100;
const MINUTE = 60 * 1000;
const WRITES_A_MINUTE = 120;

/** One signed-in browser. */
export interface Session {
  /** Whether this session may write again now. */
  mayWrite(): boolean;
  /** Ends the session because the person asked for it. */
  signOut(): void;
}

interface Entry {
  readonly endsAt: number;
  signedOut: boolean;
  minute: number;
  writes: number;
}

/**
 * The sign-ins on this PC. They live only in this process and end with it. Tickets and tokens are kept
 * as hashes, and nothing here is valid on another listener.
 */
export class PcSessions {
  readonly #now: () => number;
  readonly #tickets = new Map<string, number>();
  readonly #sessions = new Map<string, Entry>();

  constructor(now: () => number = Date.now) {
    this.#now = now;
  }

  /** A ticket that signs one browser in, once, within 30 seconds. */
  createTicket(): string {
    for (const [ticket, endsAt] of this.#tickets) if (endsAt <= this.#now()) this.#tickets.delete(ticket);
    const ticket = randomText();
    this.#tickets.set(hash(ticket), this.#now() + TICKET_LIFE);
    return ticket;
  }

  /** Trades a ticket for a token, or returns null when the ticket was used, is too old or never existed. */
  trade(ticket: string): string | null {
    const key = hash(ticket);
    const endsAt = this.#tickets.get(key);
    this.#tickets.delete(key);
    if (endsAt === undefined || endsAt <= this.#now()) return null;
    const token = randomText();
    this.#sessions.set(hash(token), { endsAt: this.#now() + SESSION_LIFE, signedOut: false, minute: 0, writes: 0 });
    for (const [oldest] of this.#sessions) {
      if (this.#sessions.size <= MOST_SESSIONS) break;
      this.#sessions.delete(oldest);
    }
    return token;
  }

  find(token: string): Session | typeof SESSION_ENDED | typeof SIGNED_OUT {
    const key = hash(token);
    const entry = this.#sessions.get(key);
    if (entry === undefined) return SESSION_ENDED;
    if (entry.endsAt <= this.#now()) {
      this.#sessions.delete(key);
      return SESSION_ENDED;
    }
    if (entry.signedOut) return SIGNED_OUT;
    return {
      mayWrite: () => {
        const minute = Math.floor(this.#now() / MINUTE);
        if (entry.minute !== minute) Object.assign(entry, { minute, writes: 0 });
        entry.writes += 1;
        return entry.writes <= WRITES_A_MINUTE;
      },
      signOut: () => { entry.signedOut = true; },
    };
  }

  /** Signs every browser out, and returns how many there were. An unused ticket ends too. */
  endAll(): number {
    this.#tickets.clear();
    const open = [...this.#sessions.values()].filter((entry) => !entry.signedOut && entry.endsAt > this.#now());
    for (const entry of open) entry.signedOut = true;
    return open.length;
  }
}

function hash(secret: string): string {
  return createHash("sha256").update(secret).digest("base64url");
}
