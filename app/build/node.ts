import { builtinModules } from "node:module";
import { join } from "node:path";

import { build, type Plugin } from "rolldown";

import { groupByPackage } from "./groups.ts";

const APP = join(import.meta.dirname, "..");
const BUILT_IN = new Set(builtinModules);

/** The 3.x libraries start Git, so they are in one file of their own, which `tests/built_files.py` names. */
const LIBRARY = { name: "library", test: /[\\/]tools[\\/](?:dashboard|plans|routing)[\\/][^\\/]+\.[cm]js$/, priority: 100 };

/** Gives every built-in module its `node:` name, which is the form the package checks accept. */
const builtIns: Plugin = {
  name: "upshot-built-ins",
  resolveId: {
    order: "pre",
    handler(source) {
      const name = source.replace(/^node:/, "");
      return BUILT_IN.has(name) || source.startsWith("node:") ? { id: `node:${name}`, external: true } : null;
    },
  },
};

/**
 * Pino finds a log transport by its caller's path and starts it from files beside its own source, which
 * a bundle does not have. Without this, the built server would hold code that can only fail.
 */
const noLogTransports: Plugin = {
  name: "upshot-no-log-transports",
  load: {
    filter: { id: /[\\/]node_modules[\\/]pino[\\/]lib[\\/](?:transport|caller)\.js$/ },
    handler: (id) => id.endsWith("caller.js")
      ? "module.exports = () => [];"
      : 'module.exports = () => { throw new Error("Log transports are not part of the built files."); };',
  },
};

/** Builds the command, the server and the worker as modules that import only each other and Node.js. */
export async function buildNode(out: string, plugins: Plugin[]): Promise<void> {
  await build({
    cwd: APP,
    input: {
      command: "cli/index.ts",
      server: "server/index.ts",
      worker: "server/worker.ts",
    },
    platform: "node",
    tsconfig: false,
    transform: { define: { "process.env.NODE_ENV": JSON.stringify("production") } },
    plugins: [builtIns, noLogTransports, ...plugins],
    output: {
      dir: out,
      format: "esm",
      minify: false,
      comments: false,
      entryFileNames: "[name].mjs",
      chunkFileNames: "[name].mjs",
      codeSplitting: {
        groups: [LIBRARY, ...groupByPackage({
          zod: ["zod"],
          uri: ["fast-uri"],
          ajv: ["ajv"],
          pino: ["pino", "sonic-boom", "pino-std-serializers", "safe-stable-stringify", "@pinojs/redact"],
          json: ["fast-json-stringify", "ajv-formats", "json-schema-ref-resolver", "@fastify/merge-json-schemas"],
          "fastify-config": ["fastify/lib/config-validator.js"],
          routing: ["find-my-way", "semver", "ret", "safe-regex2", "fast-querystring"],
          requests: ["light-my-request", "cookie", "set-cookie-parser", "avvio", "ipaddr.js", "secure-json-parse", "toad-cache"],
          fastify: ["fastify"],
          marked: ["marked"],
        })],
      },
    },
  });
}
