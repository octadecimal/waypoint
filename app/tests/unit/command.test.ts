import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { connect, createServer as createSocketServer } from "node:net";
import { join } from "node:path";
import { test } from "node:test";

import { run } from "../../cli/index.ts";
import { readRecord } from "../../server/instance/index.ts";
import { openPrivateFolder } from "../../server/private-folder/index.ts";
import { build, BUILD_INFO, newHome, start } from "./fixtures.ts";

const ABOUT = "Upshot dashboard 4.0.0-preview.3 (build 0123456789ab, a preview)";

function buildWith(changes: Readonly<Record<string, unknown>>): string {
  const folder = join(newHome(), "build");
  mkdirSync(folder);
  writeFileSync(join(folder, "build.json"), JSON.stringify({ ...BUILD_INFO, ...changes }));
  return folder;
}

test("dashboard next --version names the version, the build and that it is a preview", async () => {
  const home = newHome();
  assert.deepEqual(await run(["dashboard", "next", "--version"], { folder: build, home }), { stdout: ABOUT, stderr: "", code: 0 });
  assert.ok(!existsSync(join(home, ".upshot-dashboard")));
});

test("a ready build is not called a preview", async () => {
  const folder = buildWith({ version: "4.0.0", ready: true });
  assert.equal((await run(["dashboard", "next", "--version"], { folder })).stdout, "Upshot dashboard 4.0.0 (build 0123456789ab)");
});

const ABSENT = [
  ["dashboard", "next", "--version", "more"], ["dashboard", "next", "other"], ["dashboard", "next", "stop", "more"], ["dashboard", "next", "startup", "enable"],
  ["dashboard", "next", "phone", "on"], ["dashboard", "next", "quota", "enable"], ["inbox", "take"], ["quota"],
];
for (const args of ABSENT) {
  test(`a command that the build lacks says so: ${args.join(" ")}`, async () => {
    const result = await run(args, { folder: build, home: newHome() });
    assert.equal(result.code, 2);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, new RegExp(`does not have \`upshot ${args.join(" ")}\``));
  });
}

test("a damaged build record is refused", async () => {
  const result = await run(["dashboard", "next", "--version"], { folder: buildWith({ build: "not a build" }) });
  assert.equal(result.code, 1);
});

test("status, sign-out and stop say so when no server runs, and create nothing", async () => {
  const home = newHome();
  for (const command of ["status", "sign-out", "stop"]) {
    const result = await run(["dashboard", "next", command], { folder: build, home });
    assert.deepEqual(result, { stdout: "The dashboard's server is not running.", stderr: "", code: 0 });
  }
  assert.ok(!existsSync(join(home, ".upshot-dashboard")));
});

test("a running server is found, gives a link that signs in, is signed out of and stops", async () => {
  const home = newHome();
  const { address, server, stopped } = await start({ home });
  const next = (...args: string[]) => run(["dashboard", "next", ...args], { folder: build, home });
  assert.equal((await next("status")).stdout, `${ABOUT} runs at ${address}/ as process ${String(process.pid)}.`);

  const { stdout } = await next("--no-open");
  const [, ticket = ""] = /#ticket=([\w-]{43})$/.exec(stdout) ?? [];
  const headers = { host: new URL(address).host, origin: address };
  assert.equal((await server.inject({ method: "POST", url: "/api/sign-in", headers, payload: { ticket } })).statusCode, 200);

  assert.equal((await next("sign-out")).stdout, "Signed out of 1 browser session.");
  assert.match((await next("stop")).stdout, /^The dashboard's server stopped\./);
  await stopped;
  assert.equal((await next("status")).stdout, "The dashboard's server is not running.");
});

test("stop waits until the server closed everything, not only its port", async () => {
  const home = newHome();
  const { address } = await start({ home });
  const { hostname, port, host } = new URL(address);
  // A request whose body never comes keeps the server busy for a moment after its port closed.
  const unfinished = connect(Number(port), hostname);
  unfinished.on("error", () => undefined);
  await new Promise<void>((resolve) => {
    const head = `POST /api/proof HTTP/1.1\r\nHost: ${host}\r\nOrigin: ${address}\r\nContent-Type: application/json\r\nContent-Length: 9\r\nExpect: 100-continue\r\n\r\n`;
    unfinished.once("data", () => { resolve(); }).write(head);
  });
  assert.match((await run(["dashboard", "next", "stop"], { folder: build, home })).stdout, /server stopped/);
  assert.equal(readRecord(openPrivateFolder(home, { create: true }))?.run, null);
});

/** What a program on the port can answer. The last one passes the question on to the real server and repeats its proof. */
const ANSWERS: readonly [string, (real: string, body: string) => Promise<string>][] = [
  ["nothing useful", () => Promise.resolve("{}")],
  ["a made-up proof", () => Promise.resolve(JSON.stringify({ run: "a".repeat(43), signature: "b".repeat(86) }))],
  ["the real server's proof", async (real, body) => {
    const response = await fetch(`${real}/api/proof`, { method: "POST", headers: { origin: real, "content-type": "application/json" }, body });
    return response.text();
  }],
];
for (const [label, answer] of ANSWERS) {
  test(`a program on the port that answers with ${label} gets only a challenge`, async () => {
    const home = newHome();
    const { address } = await start({ home });
    const received: string[] = [];
    const stranger = createServer((request, response) => {
      let body = "";
      request.on("data", (part: Buffer) => { body += part.toString(); }).on("end", () => {
        received.push(`${request.method ?? ""} ${request.url ?? ""} ${request.headers.authorization ?? "-"} ${body.replace(/[\w-]{43}/, "<challenge>")}`);
        void answer(address, body).then((text) => { response.end(text); });
      });
    });
    const port = await new Promise<number>((resolve) => {
      stranger.listen(0, "127.0.0.1", () => {
        const listening = stranger.address();
        resolve(typeof listening === "object" && listening !== null ? listening.port : 0);
      });
    });
    // The same key, run and command key as the real server, at the stranger's port.
    const folder = openPrivateFolder(home, { create: true });
    const record = readRecord(folder);
    folder.write("server.json", JSON.stringify({ ...record, port }));
    for (const command of ["status", "sign-out", "stop"]) {
      const result = await run(["dashboard", "next", command], { folder: build, home });
      assert.match(result.stdout, /not running\. Another program answers/);
    }
    stranger.close();
    assert.deepEqual(new Set(received), new Set(['POST /api/proof - {"challenge":"<challenge>"}']));
    assert.equal(received.length, 3);
  });
}

test("a program that accepts a connection and stays silent is reported within seconds", async () => {
  const home = newHome();
  const { stop } = await start({ home });
  const folder = openPrivateFolder(home, { create: true });
  const record = readRecord(folder);
  await stop();
  const silent = createSocketServer((socket) => { socket.on("error", () => undefined); });
  await new Promise<void>((resolve) => { silent.listen(record?.port, "127.0.0.1", resolve); });
  folder.write("server.json", JSON.stringify(record));
  const result = await run(["dashboard", "next", "status"], { folder: build, home });
  silent.close();
  assert.equal(result.code, 1);
  assert.match(result.stderr, /does not answer\. The dashboard's server was process \d+/);
});
