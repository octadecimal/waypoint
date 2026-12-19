import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";

import { ESLint } from "eslint";

const APP = join(import.meta.dirname, "..", "..");
const eslint = new ESLint({
  cwd: APP,
  // The cases are text, not files, so the rules that need types are off here.
  overrideConfig: { languageOptions: { parserOptions: { projectService: false, project: null } } },
  ruleFilter: ({ ruleId }) => UNTYPED.has(ruleId),
});
const UNTYPED = new Set([
  "upshot/boundaries",
  "no-restricted-globals",
  "no-restricted-properties",
  "@typescript-eslint/no-explicit-any",
  "@typescript-eslint/no-non-null-assertion",
  "@typescript-eslint/ban-ts-comment",
  "@typescript-eslint/consistent-type-assertions",
]);

async function ruleFor(file: string, code: string): Promise<(string | null)[]> {
  const [result] = await eslint.lintText(code, { filePath: join(APP, file) });
  return result?.messages.map((message) => message.ruleId) ?? [];
}

const BOUNDARY = "upshot/boundaries";
const REFUSED: readonly [string, string, string, string][] = [
  ["the client imports the server", "client/main.tsx", 'import "../server/index.ts";', BOUNDARY],
  ["the client names a server type", "client/main.tsx", 'type A = import("../server/index.ts").A; export type { A };', BOUNDARY],
  ["shared code imports the server", "shared/build-info.ts", 'export * from "../server/index.ts";', BOUNDARY],
  ["the client imports Node.js", "client/main.tsx", 'import "node:fs";', BOUNDARY],
  ["the client reaches outside the app", "client/main.tsx", 'import "../../tools/upshot.mjs";', BOUNDARY],
  ["an area skips another's entry file", "server/index.ts", 'import "./quota/store.ts";', BOUNDARY],
  ["an area skips a sibling's entry file", "server/inbox/index.ts", 'import "../quota/store.ts";', BOUNDARY],
  ["an area imports a folder inside another", "server/inbox/index.ts", 'import "../quota/sub/index.ts";', BOUNDARY],
  ["a command imports a folder inside a server area", "cli/index.ts", 'import "../server/quota/sub/index.ts";', BOUNDARY],
  ["another module starts programs", "server/index.ts", 'import { spawn } from "node:child_process"; spawn("git");', BOUNDARY],
  ["a program module without its prefix", "cli/index.ts", 'await import("child_process");', BOUNDARY],
  ["the server loads an HTTP client", "server/index.ts", 'import "node:https";', BOUNDARY],
  ["a command calls a server by itself", "cli/next/index.ts", 'import "node:http";', BOUNDARY],
  ["the loopback module reaches further", "cli/loopback/index.ts", 'import "node:https";', BOUNDARY],
  ["a command loads a hidden way to import", "cli/index.ts", 'import { createRequire } from "node:module"; createRequire("x");', BOUNDARY],
  ["an import by a computed name", "server/index.ts", "export const a = (name: string) => import(name);", BOUNDARY],
  ["the server fetches", "server/index.ts", 'export const a = fetch("/");', "no-restricted-globals"],
  ["a command fetches through the global object", "cli/index.ts", 'export const a = globalThis.fetch("/");', "no-restricted-properties"],
  ["the server asks for a module unseen", "server/index.ts", 'process.getBuiltinModule("net");', "no-restricted-properties"],
  ["any", "shared/build-info.ts", "export const a: any = 1;", "@typescript-eslint/no-explicit-any"],
  ["a cast", "shared/build-info.ts", "export const a = JSON.parse(\"1\") as number;", "@typescript-eslint/consistent-type-assertions"],
  ["a non-null assertion", "shared/build-info.ts", "export const a = [1].at(0)!;", "@typescript-eslint/no-non-null-assertion"],
  ["@ts-ignore", "shared/build-info.ts", "// @ts-ignore: a reason that is long enough\nexport const a = 1;", "@typescript-eslint/ban-ts-comment"],
];

for (const [label, file, code, rule] of REFUSED) {
  test(`lint refuses: ${label}`, async () => {
    assert.ok((await ruleFor(file, code)).includes(rule));
  });
}

test("lint refuses a suppression comment, which also hides nothing", async () => {
  const rules = await ruleFor("shared/build-info.ts", "// eslint-disable-next-line\nexport const a: any = 1;");
  assert.ok(rules.includes("@typescript-eslint/no-explicit-any"));
  assert.ok(rules.includes(null), "the comment itself is reported");
});

const ALLOWED: readonly [string, string, string][] = [
  ["the client imports shared code", "client/main.tsx", 'import "../shared/build-info.ts";'],
  ["an area imports another's entry file", "server/inbox/index.ts", 'import "../quota/index.ts"; import "./store.ts";'],
  ["an area imports a folder inside itself", "server/inbox/index.ts", 'import "./sub/index.ts"; import "./sub/store.ts";'],
  ["an entry file with components", "client/main.tsx", 'import "./proof/index.tsx";'],
  ["a command imports the server's own entry", "cli/index.ts", 'import "../server/index.ts";'],
  ["a command imports a server area", "cli/index.ts", 'import "../server/build-info/index.ts";'],
  ["the server imports a 3.x library", "server/snapshots/index.ts", 'import "../../../tools/dashboard/snapshot.mjs";'],
  ["the program module starts programs", "server/programs/index.ts", 'import { spawn } from "node:child_process"; spawn("git");'],
  ["the loopback module calls a server on this machine", "cli/loopback/index.ts", 'import { request } from "node:http"; request({ port: 1 });'],
  ["the client fetches", "client/main.tsx", 'export const a = fetch("/");'],
  ["a documented proof that a case is refused", "tests/unit/x.test.ts", "// @ts-expect-error a number is not a string here\nexport const a: string = 1;"],
];

for (const [label, file, code] of ALLOWED) {
  test(`lint allows: ${label}`, async () => {
    assert.deepEqual(await ruleFor(file, code), []);
  });
}
