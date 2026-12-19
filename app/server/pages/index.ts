import { createHash } from "node:crypto";
import fs from "node:fs";
import { extname, join } from "node:path";
import { gzipSync } from "node:zlib";

import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";

import type { BuildInfo } from "../../shared/build-info.ts";

const CONTENT_TYPES = new Map([
  [".css", "text/css; charset=utf-8"],
  [".html", "text/html; charset=utf-8"],
  [".js", "text/javascript; charset=utf-8"],
]);
const CLIENT = "client/";
const INDEX = `${CLIENT}index.html`;

type SendPage = (request: FastifyRequest, reply: FastifyReply) => FastifyReply;

/**
 * Serves the client files that `build.json` lists. They are read once, at start, so that a host which then
 * deletes or replaces the plugin folder cannot give an open page files from two builds.
 * Returns what sends the page itself, for an address that only the client knows.
 */
export function addPages(server: FastifyInstance, folder: string, info: BuildInfo): SendPage {
  const names = Object.keys(info.files).filter((name) => name.startsWith(CLIENT));
  const senders = new Map(names.map((name) => [name, sender(join(folder, name), info.files[name])]));
  for (const [name, send] of senders) {
    const url = name === INDEX ? "/" : `/${name.slice(CLIENT.length)}`;
    server.get(url, { config: { access: "page" } }, async (request, reply) => send(request, reply));
  }
  const index = senders.get(INDEX);
  if (index === undefined) throw new Error("The build has no page.");
  return index;
}

function sender(file: string, hash: string | undefined): SendPage {
  const content = fs.readFileSync(file);
  if (createHash("sha256").update(content).digest("hex") !== hash) throw new Error("A built file does not match its hash.");
  const compressed = gzipSync(content);
  const type = CONTENT_TYPES.get(extname(file)) ?? "application/octet-stream";
  return (request, reply) => {
    // The browser asks again each time, so that a new build shows at once.
    reply.headers({ "cache-control": "no-cache", etag: `"${hash}"`, vary: "accept-encoding" }).type(type);
    if (request.headers["if-none-match"] === `"${hash}"`) return reply.code(304).send();
    const takesGzip = /\bgzip\b(?!\s*;\s*q=0(?:\.0*)?\s*(?:,|$))/.test(String(request.headers["accept-encoding"]));
    return takesGzip ? reply.header("content-encoding", "gzip").send(compressed) : reply.send(content);
  };
}
