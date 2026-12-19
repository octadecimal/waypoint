import assert from "node:assert/strict";
import { test } from "node:test";

import { PcSessions } from "../../server/sessions/index.ts";

const DAY = 24 * 60 * 60 * 1000;

function signedIn(sessions: PcSessions): string {
  const token = sessions.trade(sessions.createTicket());
  assert.ok(token !== null);
  return token;
}

test("a session lasts 30 days, and its end is not a sign-out", () => {
  let now = 0;
  const sessions = new PcSessions(() => now);
  const token = signedIn(sessions);
  now = 30 * DAY - 1;
  assert.equal(typeof sessions.find(token), "object");
  now += 1;
  assert.equal(sessions.find(token), "session-ended");
});

test("tokens and tickets are random, and one is not the other", () => {
  const sessions = new PcSessions();
  const ticket = sessions.createTicket();
  const token = signedIn(sessions);
  assert.notEqual(ticket, sessions.createTicket());
  assert.notEqual(token, signedIn(sessions));
  assert.equal(sessions.find(ticket), "session-ended");
  assert.equal(sessions.trade(token), null);
});

test("the server never holds more than 100 sessions: the oldest ends first", () => {
  const sessions = new PcSessions();
  const tokens = Array.from({ length: 101 }, () => signedIn(sessions));
  assert.equal(sessions.find(tokens[0] ?? ""), "session-ended");
  assert.equal(typeof sessions.find(tokens[1] ?? ""), "object");
  assert.equal(sessions.endAll(), 100);
});

