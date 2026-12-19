import AxeBuilder from "@axe-core/playwright";
import { expect } from "@playwright/test";

import { test } from "./built-server.ts";

test("the built page runs each client library @smoke", async ({ installation, page }) => {
  const problems: string[] = [];
  page.on("console", (message) => {
    const missingIcon = message.location().url.endsWith("/favicon.ico");
    if (message.type() === "error" && !missingIcon && !isScrollLockStyle(message.text())) problems.push(message.text());
  });
  page.on("pageerror", (error) => { problems.push(error.message); });

  await page.goto(await installation.link());
  await expect(page.getByRole("heading", { name: "Upshot 4.0 preview" })).toBeVisible();

  await page.getByRole("link", { name: "Second page" }).click();
  await expect(page).toHaveURL(/\/second$/);
  await page.getByRole("button", { name: "Pressed 0 times" }).click();
  await expect(page.getByRole("button", { name: "Pressed 1 times" })).toBeVisible();

  await page.goBack();
  const opener = page.getByRole("button", { name: "Show the build" });
  await expect(opener).toHaveCSS("background-color", /^(?!rgba\(0, 0, 0, 0\))/);
  await opener.click();
  await expect(page.getByRole("dialog", { name: "Build" })).toContainText(/4\.0\.0\S*, build [0-9a-f]{12}/);
  await page.keyboard.press("Escape");
  await expect(opener).toBeFocused();
  expect(problems).toEqual([]);
});

/** Radix locks scrolling with a style element, which the content policy blocks until the shell slice replaces it. */
function isScrollLockStyle(problem: string): boolean {
  return problem.includes("style-src") || problem.includes("inline style");
}

test("the page has no accessibility violation and does not scroll sideways", async ({ app: page }) => {
  await page.getByRole("button", { name: "Show the build" }).click();
  await expect(page.getByRole("dialog")).toContainText("build");
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations).toEqual([]);
  expect(await page.evaluate("document.documentElement.scrollWidth <= window.innerWidth")).toBe(true);
});
