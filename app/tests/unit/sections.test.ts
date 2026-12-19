import assert from "node:assert/strict";
import { test } from "node:test";

import { SectionStore } from "../../server/sections/index.ts";
import type { Section, SectionContent } from "../../shared/sections.ts";

const ID = "a".repeat(64);
const overview = (verified: number): SectionContent => ({ name: "overview", data: { projects: [], activeCount: { coverage: "complete", verified } } });
const gone: SectionContent = { name: `project:${ID}`, data: { id: ID, name: "Atlas", state: "unavailable", reason: "no-answer" } };

function setUp() {
  let now = 0;
  const sent: Section[] = [];
  const store = new SectionStore(() => now);
  store.subscribe((section) => { sent.push(section); });
  return { store, sent, at: (seconds: number) => { now = Date.UTC(2026, 11, 19, 14, 32, seconds); } };
}

test("a changed section is sent with the next revision, and an unchanged one sends nothing", () => {
  const { store, sent, at } = setUp();
  at(1);
  store.set(overview(1));
  at(2);
  store.set(overview(1));
  assert.deepEqual(sent.map(({ revision, changedAt }) => [revision, changedAt]), [[1, "2026-12-19T14:32:01.000Z"]]);
  at(3);
  store.set(overview(2));
  assert.deepEqual(sent[1], { ...overview(2), revision: 2, changedAt: "2026-12-19T14:32:03.000Z", stale: null });
  assert.deepEqual(store.get("overview"), sent[1]);
});

test("a section that cannot be read again stays, marked with when it was last right", () => {
  const { store, sent, at } = setUp();
  at(1);
  store.set(overview(1));
  at(5);
  store.set(overview(1));
  at(40);
  store.markStale("overview", "timeout");
  at(50);
  store.markStale("overview", "timeout");
  assert.equal(sent.length, 2);
  assert.deepEqual(sent[1], { ...overview(1), revision: 2, changedAt: "2026-12-19T14:32:01.000Z", stale: { since: "2026-12-19T14:32:05.000Z", reason: "timeout" } });
  at(55);
  store.set(overview(1));
  assert.deepEqual(sent.slice(2).map(({ revision, stale }) => [revision, stale]), [[3, null]]);
  store.markStale("quota", "crash");
  assert.equal(store.get("quota"), undefined);
});

test("a section that comes back goes on from its last revision", () => {
  const { store, sent } = setUp();
  store.set(gone);
  store.remove(gone.name);
  assert.equal(store.get(gone.name), undefined);
  store.set(gone);
  assert.deepEqual(sent.map(({ revision }) => revision), [1, 2]);
});

test("an unknown field never reaches a section, and data that breaks the contract is refused", () => {
  const { store } = setUp();
  const extra = { projects: [], activeCount: { coverage: "complete" as const, verified: 0 }, path: "C:\\secret" };
  store.set({ name: "overview", data: extra });
  assert.ok(!JSON.stringify(store.list("pc")).includes("secret"));
  assert.throws(() => { store.set(overview(-1)); });
  assert.deepEqual(store.get("overview")?.revision, 1);
});

test("only the PC sees the devices", () => {
  const { store } = setUp();
  store.set({ name: "devices", data: { devices: [] } });
  store.set(overview(1));
  assert.deepEqual(store.list("pc").map(({ name }) => name), ["devices", "overview"]);
  assert.deepEqual(store.list("phone").map(({ name }) => name), ["overview"]);
});

test("a listener that left hears nothing more", () => {
  const { store } = setUp();
  let heard = 0;
  const leave = store.subscribe(() => { heard += 1; });
  store.set(overview(1));
  leave();
  store.set(overview(2));
  assert.equal(heard, 1);
});
