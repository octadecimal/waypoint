import { type ChildProcess, spawn } from "node:child_process";
import { join } from "node:path";

/** How long the browser opener has to report a failure. It may then live as long as the browser it became. */
const OPENER_DEADLINE = 2000;

export interface StartedServer {
  /** The exit code once the process ended, and undefined while it runs. */
  exitCode(): number | null | undefined;
}

/**
 * Starts a server with this Node.js that outlives the command. It has no deadline, because it is the one
 * program that is meant to keep running. Its folder is not the plugin's, which a host must be able to delete.
 */
export function startServerProcess(module: string, folder: string): StartedServer {
  const child = spawn(process.execPath, [module], { cwd: folder, detached: true, stdio: "ignore", windowsHide: true });
  let code: number | null | undefined;
  child.once("exit", (exitCode) => { code = exitCode; });
  child.once("error", () => { code = null; });
  child.unref();
  return { exitCode: () => code };
}

/** Opens an address in the default browser. False means that this system has no opener, or that it failed. */
export async function openBrowser(address: string, folder: string): Promise<boolean> {
  const opener = browserOpener(process.platform, process.env);
  if (opener === null) return false;
  const [program, ...args] = opener;
  const child = spawn(program, [...args, address], { cwd: folder, detached: true, stdio: "ignore", windowsHide: true });
  const opened = await hasNotFailed(child);
  child.unref();
  return opened;
}

async function hasNotFailed(child: ChildProcess): Promise<boolean> {
  const result = Promise.withResolvers<boolean>();
  const deadline = setTimeout(() => { result.resolve(true); }, OPENER_DEADLINE);
  child.once("error", () => { result.resolve(false); });
  child.once("exit", (code) => { result.resolve(code === 0); });
  const opened = await result.promise;
  clearTimeout(deadline);
  return opened;
}

/** The program that opens the default browser, with the arguments before the address. */
export function browserOpener(platform: NodeJS.Platform, env: NodeJS.ProcessEnv): [string, ...string[]] | null {
  if (platform === "win32") {
    return [join(env["SystemRoot"] ?? "C:\\Windows", "System32", "rundll32.exe"), "url.dll,FileProtocolHandler"];
  }
  if (platform === "darwin") return ["/usr/bin/open"];
  return env["DISPLAY"] === undefined && env["WAYLAND_DISPLAY"] === undefined ? null : ["xdg-open"];
}
