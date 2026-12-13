import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright-core";

/** Starts the built Next.js app against the emulators and a Chromium browser; both stop when the test ends. */
/** Starts the built app on `port`, with any extra environment `env`, and a browser. */
export async function startAppAndBrowser(t, port, env = {}) {
  assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST, "127.0.0.1:9099");
  assert.equal(process.env.FIRESTORE_EMULATOR_HOST, "127.0.0.1:8080");
  const base = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", String(port)], {
    env: { ...process.env, FIREBASE_PROJECT_ID: "demo-iia-uganda", ...env }, stdio: "inherit",
  });
  t.after(() => server.kill());
  for (let attempt = 0; ; attempt++) {
    if (server.exitCode !== null) throw new Error("Next.js stopped before the browser check.");
    if (await fetch(base + "/staff").then(r => r.ok).catch(() => false)) break;
    if (attempt > 60) throw new Error("Next.js did not start.");
    await delay(500);
  }
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN || undefined });
  t.after(() => browser.close());
  return { base, browser };
}

export async function signInAs(page, base, email, password) {
  await page.goto(base + "/staff");
  await page.getByLabel("Staff email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}

export async function assertFitsViewport(page) {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    "The page should fit the viewport horizontally");
}
