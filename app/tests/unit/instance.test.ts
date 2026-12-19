import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { join } from "node:path";
import { after, test } from "node:test";

import { z } from "zod";

import { Identity, openIdentity, readIdentity } from "../../server/identity/index.ts";
import { startServer } from "../../server/index.ts";
import { listenOnFreePort, readRecord, takeLock } from "../../server/instance/index.ts";
import { openPrivateFolder, type PrivateFolder } from "../../server/private-folder/index.ts";
import { proofSchema } from "../../shared/sign-in.ts";
import { build, newHome, start } from "./fixtures.ts";

const foreign: Server[] = [];
after(() => { for (const server of foreign) server.close(); });

/** Another program that listens on a port, and remembers what it was sent. */
async function foreignProgram(port: number): Promise<string[]> {
  const received: string[] = [];
  const server = createServer((request, response) => { received.push(request.url ?? ""); response.end("{}"); });
  await new Promise<void>((resolve) => { server.listen(port, "127.0.0.1", resolve); });
  foreign.push(server);
  return received;
}

const folderOf = (home: string): PrivateFolder => openPrivateFolder(home, { create: true });

test("two starts leave one server, and a stopped one makes room at the same address", async () => {
  const home = newHome();
  const [first, second] = await Promise.all([startServer({ home, folder: build }), startServer({ home, folder: build })]);
  const server = first ?? second;
  assert.ok(server !== null && (first === null || second === null), "exactly one started");
  const { port, run } = readRecord(folderOf(home)) ?? {};
  assert.equal(server.address, `http://127.0.0.1:${String(port)}`);
  assert.equal(run?.pid, process.pid);
  await server.stop();
  assert.equal(readRecord(folderOf(home))?.run, null);
  assert.equal((await start({ home })).address, server.address);
});

test("the lock is held until it is released", () => {
  const folder = folderOf(newHome());
  const release = takeLock(folder);
  assert.ok(release !== null);
  assert.equal(takeLock(folder), null);
  release();
  const again = takeLock(folder);
  assert.ok(again !== null);
  again();
});

test("a first start does not replace a lock file that another start just made", () => {
  const folder = folderOf(newHome());
  const release = takeLock(folder);
  assert.ok(release !== null);
  // This start looked for the file just before the other one made it.
  assert.equal(takeLock({ ...folder, read: () => null }), null);
  release();
});

test("the record of a server that crashed does not stop the next one, which keeps the address", async () => {
  const home = newHome();
  const { address, stop } = await start({ home });
  await stop();
  const port = Number(new URL(address).port);
  folderOf(home).write("server.json", JSON.stringify({ port, run: { id: "old", pid: process.pid, control: "old" } }));
  assert.equal((await start({ home })).address, address);
});

test("a damaged record does not stop the server", async () => {
  const home = newHome();
  folderOf(home).write("server.json", "{");
  await start({ home });
  assert.equal(typeof readRecord(folderOf(home))?.port, "number");
});

test("a server whose port another program holds moves, keeps the new port and sends that program nothing", async () => {
  const home = newHome();
  const first = await start({ home });
  await first.stop();
  const received = await foreignProgram(Number(new URL(first.address).port));
  const second = await start({ home });
  assert.notEqual(second.address, first.address);
  assert.deepEqual(received, []);
  await second.stop();
  assert.equal((await start({ home })).address, second.address);
});

test("a new port is tried again while it is taken, and any other failure is not hidden", async () => {
  const tried: number[] = [];
  const listen = (port: number) => {
    tried.push(port);
    return port === 20_003 ? Promise.resolve() : Promise.reject(Object.assign(new Error("taken"), { code: port === 20_001 ? "EACCES" : "EADDRINUSE" }));
  };
  let next = 20_000;
  assert.equal(await listenOnFreePort(listen, 25_000, () => (next += 1)), 20_003);
  assert.deepEqual(tried, [25_000, 20_001, 20_002, 20_003]);
  await assert.rejects(listenOnFreePort(() => Promise.reject(new Error("broken")), null), /broken/);
  await assert.rejects(listenOnFreePort(() => Promise.reject(Object.assign(new Error("all taken"), { code: "EADDRINUSE" })), null), /all taken/);
});

test("a server proves its address and its run with the installation's key, also after a restart", async () => {
  const home = newHome();
  const challenge = "c".repeat(43);
  const prove = async ({ server, address }: Awaited<ReturnType<typeof start>>) => {
    const headers = { host: new URL(address).host, origin: address };
    const response = await server.inject({ method: "POST", url: "/api/proof", headers, payload: { challenge } });
    return { address, ...proofSchema.parse(response.json()) };
  };
  const first = await start({ home });
  const one = await prove(first);
  await first.stop();
  const two = await prove(await start({ home }));
  const key = readIdentity(folderOf(home));
  assert.ok(key !== null);
  assert.ok(key.proves(one.address, one.run, challenge, one.signature));
  assert.ok(key.proves(two.address, two.run, challenge, two.signature));
  assert.notEqual(one.run, two.run);
  assert.ok(!key.proves("http://127.0.0.1:1", one.run, challenge, one.signature), "another address");
  assert.ok(!key.proves(one.address, two.run, challenge, one.signature), "another run");
  assert.ok(!key.proves(one.address, one.run, "d".repeat(43), one.signature), "another challenge");
  assert.ok(!new Identity().proves(one.address, one.run, challenge, one.signature), "another installation");
});

test("a damaged key is refused and left alone, and the log says that the start failed", async () => {
  const home = newHome();
  const folder = folderOf(home);
  openIdentity(folder);
  folder.write("installation-key.pem", "damaged");
  assert.throws(() => openIdentity(folder), /is damaged/);
  await assert.rejects(startServer({ home, folder: build }), /is damaged/);
  assert.equal(folder.read("installation-key.pem"), "damaged");
  assert.match(folder.read("server.log") ?? "", /"event":"start-failed","code":"Error"/);
  const release = takeLock(folder);
  assert.ok(release !== null, "the failed start left the lock free");
  release();
});

test("nothing is created for a command that only looks", () => {
  const home = newHome();
  assert.equal(openPrivateFolder(home, { create: false }), null);
  assert.ok(!existsSync(join(home, ".upshot-dashboard")));
});

test("every file of a running server is private to the person", { skip: process.platform === "win32" && "Windows has no mode bits" }, async () => {
  const home = newHome();
  await start({ home });
  const { path } = folderOf(home);
  assert.equal(statSync(path).mode & 0o777, 0o700);
  for (const name of ["server.json", "installation-key.pem", "server.lock", "server.log"]) {
    assert.equal(statSync(join(path, name)).mode & 0o077, 0, name);
  }
});

test("a folder that others can use is refused", { skip: process.platform === "win32" && "Windows has no mode bits" }, () => {
  const home = newHome();
  mkdirSync(join(home, ".upshot-dashboard"), { mode: 0o755 });
  assert.throws(() => openPrivateFolder(home, { create: true }), /only you can use/);
});

test("the log holds events and no address, key or ticket", async () => {
  const home = newHome();
  const { address, stop } = await start({ home });
  const folder = folderOf(home);
  const control = readRecord(folder)?.run?.control ?? "";
  await stop();
  const log = readFileSync(folder.file("server.log"), "utf8");
  const lines = log.trim().split("\n").map((line) => z.object({ event: z.string() }).parse(JSON.parse(line)).event);
  assert.deepEqual(lines, ["started", "stopped"]);
  assert.ok(!log.includes(control) && !log.includes(new URL(address).port));
  writeFileSync(folder.file("server.log"), "x".repeat(1024 * 1024));
  await (await start({ home })).stop();
  assert.ok(statSync(folder.file("server.log")).size < 1000, "a long log starts again");
});
