import { isBuiltin } from "node:module";
import { dirname, join, relative, resolve } from "node:path";

import type { Rule } from "eslint";

const APP = join(import.meta.dirname, "..");

/** The folders that each top folder may import. A folder that is not here may import anything. */
const LAYERS: Readonly<Record<string, readonly string[]>> = {
  shared: ["shared"],
  demo: ["demo", "shared"],
  client: ["client", "demo", "shared"],
  server: ["server", "demo", "shared"],
  cli: ["cli", "server", "demo", "shared"],
};
const BROWSER_LAYERS = new Set(["shared", "demo", "client"]);
/** The one module that may start programs. */
const PROGRAMS = "server/programs/index.ts";
/** The one module that may call a server, which it can do only on this machine. */
const LOOPBACK = "cli/loopback/index.ts";
const STARTS_PROGRAMS = new Set(["child_process", "cluster"]);
const REACHES_A_NETWORK = new Set(["dgram", "dns", "dns/promises", "http", "http2", "https", "inspector", "net", "tls", "undici"]);
const HIDES_A_LOAD = new Set(["module", "vm"]);

/** Why a file of the app may not import something, or null when it may. Paths are relative to `app/`. */
export function importProblem(from: string, specifier: string): string | null {
  const [layer = ""] = from.split("/");
  const allowed = LAYERS[layer];
  if (allowed === undefined) return null;
  if (!specifier.startsWith(".")) return packageProblem(from, layer, specifier);

  const target = posix(relative(APP, resolve(APP, dirname(from), specifier)));
  const [targetLayer = ""] = target.split("/");
  if (targetLayer === "..") return BROWSER_LAYERS.has(layer) ? `${layer} may not import a file outside app/` : null;
  if (!allowed.includes(targetLayer)) return `${layer} may not import ${targetLayer}`;
  if (targetLayer !== "shared" && area(target) !== area(from) && target !== `${area(target)}/index.ts` && target !== `${area(target)}/index.tsx`) {
    return `import ${area(target)} through its index file`;
  }
  return null;
}

function packageProblem(from: string, layer: string, specifier: string): string | null {
  const name = specifier.replace(/^node:/, "");
  if (BROWSER_LAYERS.has(layer)) return isBuiltin(specifier) ? `${layer} may not import a Node.js module` : null;
  if (STARTS_PROGRAMS.has(name) && from !== PROGRAMS) return `only ${PROGRAMS} may start programs`;
  if (name === "http" && from === LOOPBACK) return null;
  if (REACHES_A_NETWORK.has(name)) return `${layer} may not load ${specifier}, which reaches a network`;
  return HIDES_A_LOAD.has(name) ? `${layer} may not load ${specifier}, which can load a module unseen` : null;
}

/** `server/quota` for `server/quota/store.ts`, and `server` for `server/index.ts`. */
function area(file: string): string {
  return file.split("/").slice(0, -1).slice(0, 2).join("/");
}

function posix(path: string): string {
  return path.replaceAll("\\", "/");
}

/** Reports each import, in any form, that crosses a boundary of the app. */
export const boundaries: Rule.RuleModule = {
  meta: {
    type: "problem",
    schema: [],
    messages: { crossing: "{{problem}}", unreadable: "Name the module with a plain string." },
  },
  create(context) {
    const from = posix(relative(APP, context.filename));
    const [layer = ""] = from.split("/");
    if (!(layer in LAYERS)) return {};
    function check(node: Rule.Node): void {
      const source = "source" in node ? node.source : null;
      if (source === null || source === undefined) return;
      if (source.type !== "Literal" || typeof source.value !== "string") {
        context.report({ node, messageId: "unreadable" });
        return;
      }
      const problem = importProblem(from, source.value);
      if (problem !== null) context.report({ node, messageId: "crossing", data: { problem } });
    }
    return {
      ImportDeclaration: check,
      ExportAllDeclaration: check,
      ExportNamedDeclaration: check,
      ImportExpression: check,
      TSImportType: check,
    };
  },
};
