import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";
import { chromium } from "playwright-core";
import { initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { assignRoles } from "../support/staff.mjs";

const projectId = "demo-iia-uganda";
const base = "http://127.0.0.1:3100";
const run = randomUUID();
const slug = "browser-forum-" + run;
const title = "Audit forum " + run.slice(0, 8);
const password = randomUUID();

const roleFor = { editor: { websiteEditor: null }, publisher: { eventsOfficer: null }, admin: { administrator: null }, unassigned: {} };

async function createAccount(app, label) {
  const email = `${label}-${run}@example.test`;
  const { uid } = await getAuth(app).createUser({ email, password });
  if (label !== "unassigned") await assignRoles(app, uid, email, roleFor[label]);
  return email;
}

async function signIn(page, email) {
  await page.goto(base + "/staff");
  await page.getByLabel("Staff email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}

async function verifyWidth(page) {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    "The page should fit the viewport horizontally");
}

test("desktop and mobile staff journeys against the running Next.js app and Firebase emulators", { timeout: 150000 }, async t => {
  assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST, "127.0.0.1:9099");
  assert.equal(process.env.FIRESTORE_EMULATOR_HOST, "127.0.0.1:8080");
  const app = initializeApp({ projectId });
  const [editor, publisher, outsider] = await Promise.all(["editor", "publisher", "unassigned"].map(role => createAccount(app, role)));
  const server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", "3100"], {
    env: { ...process.env, FIREBASE_PROJECT_ID: projectId }, stdio: "inherit",
  });
  t.after(() => server.kill());
  for (let attempt = 0; attempt < 60; attempt++) {
    if (server.exitCode !== null) throw new Error("Next.js stopped before the browser check.");
    if (await fetch(base + "/staff").then(r => r.ok).catch(() => false)) break;
    await delay(500);
  }

  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN || undefined });
  t.after(() => browser.close());
  const staff = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const visitor = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const pageErrors = [];
  for (const page of [staff, visitor]) {
    page.on("pageerror", e => pageErrors.push(e.message));
    page.setDefaultTimeout(12000);
  }

  await signIn(staff, outsider);
  await staff.getByRole("alert").filter({ hasText: "no access" }).waitFor();
  assert.equal(await staff.getByRole("button", { name: "Create event" }).count(), 0);
  await staff.getByRole("button", { name: "Sign out" }).click();
  await signIn(staff, editor);
  await staff.getByRole("button", { name: "Create event" }).click();
  await staff.getByLabel("Event title").fill(title);
  await staff.getByLabel("Public link ending").fill(slug);
  await staff.getByLabel("Public description").fill("A fictional event for browser verification.");
  await staff.getByLabel("Starts").fill("2085-05-01T09:00");
  await staff.getByLabel("Ends").fill("2085-05-01T17:00");
  await staff.getByLabel("Venue name and address").fill("Demo hall");
  await staff.getByLabel("Price (UGX)").nth(0).fill("150,000");
  await staff.getByLabel("Price (UGX)").nth(1).fill("two hundred");
  // Error state: an unreadable price is refused by the server and nothing is saved.
  await staff.getByRole("button", { name: "Save draft" }).click();
  await staff.getByRole("alert").filter({ hasText: "whole-shilling price for ticket 2" }).waitFor();
  await staff.getByLabel("Price (UGX)").nth(1).fill("200000");
  await staff.getByLabel("In person and online").check();
  await staff.getByLabel("Online joining link").fill("https://meet.example.test/private-" + run);
  await staff.getByRole("button", { name: "Add ticket type" }).click();
  await staff.getByLabel("Ticket name").nth(2).fill("Student");
  await staff.getByLabel("Price (UGX)").nth(2).fill("0");
  await staff.getByLabel("CPD hours").fill("6");
  await staff.getByLabel("Maximum participants").fill("1000");
  await staff.getByRole("button", { name: "Save draft" }).click();
  await staff.getByText("Draft saved.", { exact: true }).waitFor();
  await staff.getByRole("button", { name: "Preview saved version" }).click();
  await staff.getByRole("heading", { name: title }).waitFor();
  assert.equal(await staff.getByRole("button", { name: "Publish this version" }).count(), 0);
  await visitor.goto(base + "/events/" + slug);
  await visitor.getByRole("heading", { name: "Page unavailable" }).waitFor();

  await staff.getByRole("button", { name: "Sign out" }).click();
  await signIn(staff, publisher);
  await staff.getByRole("button", { name: "Events", exact: true }).click();
  await staff.getByRole("button", { name: title }).click();
  await staff.getByRole("button", { name: "Preview saved version" }).click();
  await verifyWidth(staff);
  await mkdir("test-results", { recursive: true });
  await staff.screenshot({ path: "test-results/staff-preview.png", fullPage: true });
  await staff.getByRole("button", { name: "Publish this version" }).click();
  await staff.getByText("The event is now public.").waitFor();
  await visitor.goto(base + "/events");
  await visitor.getByRole("link", { name: title }).click();
  await visitor.waitForURL(base + "/events/" + slug);
  await visitor.getByRole("heading", { name: title }).waitFor();
  await visitor.getByText("Demo hall · also online").waitFor();
  await visitor.getByText("UGX 150,000").waitFor();
  await visitor.getByText("UGX 200,000").waitFor();
  await visitor.getByText("Free", { exact: true }).waitFor();
  await visitor.getByText("up to 1,000 participants", { exact: false }).waitFor();
  assert.equal(await visitor.getByText("meet.example.test").count(), 0, "the private link must not be shown");
  await verifyWidth(visitor);
  await visitor.screenshot({ path: "test-results/public-event-mobile.png", fullPage: true });

  await staff.setViewportSize({ width: 390, height: 844 });
  await verifyWidth(staff);
  await staff.screenshot({ path: "test-results/staff-editor-mobile.png", fullPage: true });
  await staff.getByLabel("Event title").fill(title + " revised");
  await staff.getByRole("button", { name: "Save draft" }).click();
  await staff.getByText("Draft saved.", { exact: true }).waitFor();
  await visitor.reload();
  await visitor.getByRole("heading", { name: title, exact: true }).waitFor();
  staff.once("dialog", dialog => dialog.accept());
  await staff.getByRole("button", { name: "Withdraw from website" }).click();
  await staff.getByText("The event has been withdrawn from the website.").waitFor();
  await staff.getByText("Withdrew publication", { exact: true }).waitFor();
  await visitor.reload();
  await visitor.getByRole("heading", { name: "Page unavailable" }).waitFor();
  await visitor.goto(base + "/events");
  await visitor.getByRole("heading", { name: "Upcoming events" }).waitFor();
  assert.equal(await visitor.getByRole("link", { name: title, exact: true }).count(), 0);
  assert.deepEqual(pageErrors, []);
});
