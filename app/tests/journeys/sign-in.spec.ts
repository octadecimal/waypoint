import { expect, type Page } from "@playwright/test";

import { test } from "./built-server.ts";
import { startStranger } from "./stranger.ts";

const DRAFT = "upshot.draft";
const heading = (page: Page, name: string) => page.getByRole("heading", { name });
const saveDraft = (page: Page) => page.evaluate(`localStorage.setItem("${DRAFT}", "words that I typed")`);
const saved = (page: Page) => page.evaluate("Object.keys(localStorage).sort()");

async function token(page: Page): Promise<string> {
  return String(await page.evaluate('JSON.parse(localStorage.getItem("upshot.sign-in")).token'));
}

test("a link signs one browser in, once, and leaves the address @smoke", async ({ installation, page, browser }) => {
  const link = await installation.link();
  await page.goto(link);
  await expect(heading(page, "Upshot 4.0 preview")).toBeVisible();
  expect(page.url()).toBe(link.replace(/#.*$/, ""));
  await page.getByRole("link", { name: "Second page" }).click();
  await page.goBack();
  expect(page.url()).not.toContain("ticket");

  await page.reload();
  await expect(heading(page, "Upshot 4.0 preview")).toBeVisible();
  expect(await page.context().cookies()).toEqual([]);

  const other = await browser.newPage();
  await other.goto(link);
  await expect(heading(other, "This link no longer works")).toBeVisible();
  await other.close();
});

const ANSWERS = {
  "a page of its own": { type: "text/html", body: "<!doctype html><title>Other</title>" },
  "a made-up proof": { type: "application/json", body: JSON.stringify({ run: "a".repeat(43), signature: "b".repeat(86), error: { code: "signed-out", message: "" } }) },
};
for (const [label, answer] of Object.entries(ANSWERS)) {
  test(`a program that takes the port and answers with ${label} gets no token and no text`, async ({ installation, app }) => {
    const secret = await token(app);
    await saveDraft(app);
    const { port } = new URL(app.url());
    await installation.next("stop");
    const stranger = await startStranger(Number(port), answer);

    await app.getByRole("button", { name: "Show the build" }).click();
    await expect(heading(app, "This is a different server")).toBeVisible();
    await app.getByRole("button", { name: "Check again" }).click();
    await expect.poll(() => stranger.received.length).toBeGreaterThan(1);
    await expect(heading(app, "This is a different server")).toBeVisible();

    for (const request of stranger.received) {
      expect(request).toMatch(/^POST \/api\/proof\n/);
      expect(request).toMatch(/\n\n\{"challenge":"[\w-]{43}"\}$/);
      expect(request.toLowerCase()).not.toContain("authorization");
      expect(request).not.toContain(secret);
    }
    expect(await saved(app), "the draft stays").toContain(DRAFT);
    await stranger.close();
  });
}

test("a stopped server is named, and a token from before a restart is refused while drafts stay", async ({ installation, app }) => {
  const [address, secret] = [app.url(), await token(app)];
  await saveDraft(app);
  await installation.next("stop");
  await app.getByRole("button", { name: "Show the build" }).click();
  await expect(heading(app, "The dashboard is not answering")).toBeVisible();

  expect(await installation.link()).toContain(address);
  await app.getByRole("button", { name: "Check again" }).click();
  await expect(heading(app, "Open the dashboard again")).toBeVisible();
  expect(await saved(app)).toEqual([DRAFT]);
  const response = await app.request.get(`${address}api/session`, { headers: { origin: new URL(address).origin, authorization: `Bearer ${secret}` } });
  expect(response.status()).toBe(401);
  expect(await response.json()).toMatchObject({ error: { code: "session-ended" } });
});

test("signing out deletes the sign-in and the drafts in every tab, and ends the token", async ({ app }) => {
  const [address, secret] = [app.url(), await token(app)];
  await saveDraft(app);
  const tab = await app.context().newPage();
  await tab.goto(address);
  await expect(heading(tab, "Upshot 4.0 preview")).toBeVisible();

  await app.getByRole("button", { name: "Sign out" }).click();
  await expect(heading(app, "You are signed out")).toBeVisible();
  await expect(heading(tab, "Open the dashboard again")).toBeVisible();
  expect(await saved(app)).toEqual([]);
  const response = await app.request.get(`${address}api/session`, { headers: { origin: new URL(address).origin, authorization: `Bearer ${secret}` } });
  expect(await response.json()).toMatchObject({ error: { code: "signed-out" } });
});

test("the command signs every browser out, and the page then deletes the drafts", async ({ installation, app }) => {
  await saveDraft(app);
  expect((await installation.next("sign-out")).stdout).toBe("Signed out of 1 browser session.");
  await app.getByRole("button", { name: "Show the build" }).click();
  await expect(heading(app, "You are signed out")).toBeVisible();
  expect(await saved(app)).toEqual([]);
});

test("a page on another local port reads nothing", async ({ app, context }) => {
  const target = app.url();
  const other = await startStranger(0, { type: "text/html", body: "<!doctype html><title>Other</title>" });
  const page = await context.newPage();
  await page.goto(other.address);
  const results = await page.evaluate(`(async () => {
    const target = ${JSON.stringify(target)};
    const read = (path, options) => fetch(target + path, options).then(async (r) => r.type + ":" + (await r.text()), () => "blocked");
    const load = (tag, name) => new Promise((resolve) => {
      const element = document.createElement(tag);
      element[name] = target + "app.js";
      element.onload = () => { resolve("loaded"); };
      element.onerror = () => { resolve("blocked"); };
      document.head.append(element);
    });
    const json = { method: "POST", headers: { "content-type": "application/json" }, body: "{}" };
    const frame = document.createElement("iframe");
    frame.src = target;
    document.body.append(frame);
    await new Promise((resolve) => { frame.onload = resolve; });
    let framed = "blocked";
    try { framed = frame.contentDocument ? "readable" : "blocked"; } catch { /* Another origin. */ }
    return [
      await read(""), await read("api/session"), await read("api/session", { mode: "no-cors" }), await read("api/session", { headers: { authorization: "Bearer x" } }),
      await read("api/proof", json), await read("api/sign-in", { ...json, mode: "no-cors", headers: {} }), await load("script", "src"), framed,
      Object.keys(localStorage).length, document.cookie,
    ];
  })()`);
  expect(results).toEqual(["blocked", "blocked", expect.stringMatching(/^(opaque:|blocked)$/), "blocked", "blocked", expect.stringMatching(/^(opaque:|blocked)$/), "blocked", "blocked", 0, ""]);
  await other.close();
});
