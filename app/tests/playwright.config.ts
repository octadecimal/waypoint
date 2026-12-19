import { defineConfig } from "@playwright/test";

const PROCESSES = /processes\.spec\.ts/;
const SIGN_IN = /sign-in\.spec\.ts/;
/** The sign-in rests on browser behavior, so it is tested in Firefox too. On Windows, only where Playwright's own copy was asked for. */
const hasFirefox = process.platform !== "win32" || process.env["PLAYWRIGHT_BROWSERS_PATH"] !== undefined;
const chromium = process.platform === "win32" ? { channel: "msedge" } : {};

/**
 * Browser journeys over a fresh build in `.build/`. Windows uses its installed Edge, so nothing is
 * downloaded there, and CI runs only the journeys marked @smoke on it.
 */
export default defineConfig({
  testDir: "journeys",
  outputDir: "../test-results",
  forbidOnly: process.env["CI"] !== undefined,
  fullyParallel: true,
  reporter: "list",
  projects: [
    { name: "phone", testIgnore: PROCESSES, use: { ...chromium, viewport: { width: 390, height: 844 }, hasTouch: true } },
    { name: "desktop", testIgnore: PROCESSES, use: { ...chromium, viewport: { width: 1440, height: 900 } } },
    ...(hasFirefox ? [{ name: "firefox", testMatch: SIGN_IN, use: { browserName: "firefox" as const } }] : []),
    // No browser: the built command and server as processes.
    { name: "processes", testMatch: PROCESSES },
  ],
});
