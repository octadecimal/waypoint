import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after } from "node:test";

import { type RunningServer, startServer, type StartOptions } from "../../server/index.ts";

const root = mkdtempSync(join(tmpdir(), "upshot-server-"));
const running: RunningServer[] = [];
after(async () => {
  await Promise.all(running.map((server) => server.stop()));
  rmSync(root, { recursive: true });
});

/** A folder that looks like a build: a page, a script and the record that lists them. */
export const build = join(root, "build");
const FILES = { "client/index.html": "<!doctype html><title>The page</title>", "client/app.js": "// the script\n" };
mkdirSync(join(build, "client"), { recursive: true });
for (const [name, text] of Object.entries(FILES)) writeFileSync(join(build, name), text);
export const BUILD_INFO = {
  build: "0123456789ab",
  version: "4.0.0-preview.3",
  ready: false,
  source: "0".repeat(64),
  files: Object.fromEntries(Object.entries(FILES).map(([name, text]) => [name, createHash("sha256").update(text).digest("hex")])),
};
writeFileSync(join(build, "build.json"), JSON.stringify(BUILD_INFO));

let homes = 0;
export function newHome(): string {
  homes += 1;
  const home = join(root, `home ${String(homes)}`);
  mkdirSync(home);
  return home;
}

/** Starts a server in this process for a temporary home folder. It stops when the test file ends. */
export async function start(options: StartOptions = {}): Promise<RunningServer> {
  const server = await startServer({ home: newHome(), folder: build, ...options });
  if (server === null) throw new Error("Another server holds the lock.");
  running.push(server);
  return server;
}
