import { homedir } from "node:os";

import { readBuildInfo } from "../server/build-info/index.ts";
import { describeBuild } from "../shared/build-info.ts";
import { type Command, type CommandContext, type CommandResult, failed, succeeded } from "./command/index.ts";
import { devicesCommand } from "./devices/index.ts";
import { inboxCommand } from "./inbox/index.ts";
import { nextCommand } from "./next/index.ts";
import { quotaCommand } from "./quota/index.ts";
import { startupCommand } from "./startup/index.ts";

const version: Command = (args, { folder }) => (args.length === 0 ? Promise.resolve(succeeded(describeBuild(readBuildInfo(folder)))) : null);

/** Every command by its words, with the longest first. Each later slice fills the module of its own area. */
const COMMANDS: readonly (readonly [words: string, command: Command])[] = [
  ["dashboard next --version", version],
  ["dashboard next quota", quotaCommand],
  ["dashboard next startup", startupCommand],
  ["dashboard next phone", devicesCommand],
  ["dashboard next", nextCommand],
  ["inbox", inboxCommand],
  ["quota", quotaCommand],
];

/** Runs a command that `tools/upshot.mjs` hands over, given every argument after `upshot`. */
export async function run(args: readonly string[], changes: Partial<CommandContext> = {}): Promise<CommandResult> {
  const context = { folder: import.meta.dirname, home: homedir(), ...changes };
  for (const [words, command] of COMMANDS) {
    const name = words.split(" ");
    if (!name.every((word, index) => args[index] === word)) continue;
    try {
      const result = await command(args.slice(name.length), context);
      if (result !== null) return result;
    } catch (error) {
      return failed(error instanceof Error ? error.message : String(error));
    }
    break;
  }
  return failed(`${describeBuild(readBuildInfo(context.folder))} does not have \`upshot ${args.join(" ")}\`.`, 2);
}
