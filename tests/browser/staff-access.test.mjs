import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { test } from "node:test";
import { initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { assignRoles } from "../support/staff.mjs";
import { assertFitsViewport, signInAs, startAppAndBrowser } from "../support/browser.mjs";

const run = randomUUID();
const password = randomUUID();

test("administrator gives, delegates and removes staff access in the browser", { timeout: 150000 }, async t => {
  const app = initializeApp({ projectId: "demo-iia-uganda" }, "browser-access-" + run);
  const account = async (label, roles) => {
    const email = `${label}-${run}@example.test`;
    const { uid } = await getAuth(app).createUser({ email, password });
    if (roles) await assignRoles(app, uid, email, roles);
    return email;
  };
  const admin = await account("admin", { administrator: null });
  const officer = await account("officer", { eventsOfficer: null });
  const colleague = await account("colleague");
  const newcomer = `newcomer-${run}@example.test`;

  const { base, browser } = await startAppAndBrowser(t, 3101);
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  page.setDefaultTimeout(12000);
  await mkdir("test-results", { recursive: true });

  // An events officer sees no staff administration.
  await signInAs(page, base, officer, password);
  await page.getByRole("button", { name: "Events", exact: true }).click();
  await page.getByRole("heading", { name: "Event workspace" }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Staff access" }).count(), 0);
  await page.getByRole("button", { name: "Sign out" }).click();

  // The administrator lands on staff access.
  await signInAs(page, base, admin, password);
  await page.getByRole("button", { name: "Staff access", exact: true }).click();
  await page.getByRole("heading", { name: "Staff access" }).waitFor();

  // Invalid date: a past end date is refused by the server.
  await page.getByLabel("Staff email").fill(colleague);
  await page.getByLabel("Role").selectOption({ label: "Events officer" });
  await page.getByLabel("Until a date").check();
  const until = page.getByLabel("Last day of access (Kampala)");
  await until.evaluate(input => input.removeAttribute("min"));
  await until.fill("2020-01-01");
  await page.getByRole("button", { name: "Give access" }).click();
  await page.getByRole("alert").filter({ hasText: "in the future" }).waitFor();

  // Temporary access for an existing account.
  const endDate = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Kampala" }).format(new Date(Date.now() + 10 * 86_400_000));
  await until.fill(endDate);
  await page.getByRole("button", { name: "Give access" }).click();
  await page.getByRole("status").filter({ hasText: `${colleague} now has Events officer access.` }).waitFor();
  const colleagueRow = page.getByRole("listitem").filter({ hasText: colleague });
  await colleagueRow.getByText(/Events officer · Until/).waitFor();

  // A new person gets an account and a one-time setup link.
  await page.getByLabel("Staff email").fill(newcomer);
  await page.getByLabel("Role").selectOption({ label: "Finance officer" });
  await page.getByRole("button", { name: "Give access" }).click();
  await page.getByText("New account created").waitFor();
  assert.match(await page.getByLabel("Password setup link").inputValue(), /^https?:\/\//);
  await page.getByRole("listitem").filter({ hasText: newcomer }).getByText("Finance officer · No end date").waitFor();
  await page.screenshot({ path: "test-results/staff-access-desktop.png", fullPage: true });

  // Self-removal of administrator access is refused.
  page.once("dialog", dialog => dialog.accept());
  await page.getByRole("button", { name: `Remove System administrator access from ${admin}` }).click();
  await page.getByRole("alert").filter({ hasText: "your own administrator access" }).waitFor();

  // Removing access, then checking the activity log.
  page.once("dialog", dialog => dialog.accept());
  await page.getByRole("button", { name: `Remove Events officer access from ${colleague}` }).click();
  await page.getByRole("status").filter({ hasText: `Removed Events officer access from ${colleague}.` }).waitFor();
  await colleagueRow.first().waitFor({ state: "detached" });

  await page.getByRole("button", { name: "Activity" }).click();
  await page.getByRole("heading", { name: "Staff activity" }).waitFor();
  await page.getByText(`Removed Events officer access from ${colleague}`).waitFor();
  await page.getByText(`Gave ${newcomer} Finance officer access with no end date`).waitFor();

  // Narrow layout.
  await page.setViewportSize({ width: 390, height: 844 });
  await assertFitsViewport(page);
  await page.screenshot({ path: "test-results/staff-activity-mobile.png", fullPage: true });
  await page.getByRole("button", { name: "Staff access" }).click();
  await page.getByRole("heading", { name: "Staff access" }).waitFor();
  await assertFitsViewport(page);
  await page.screenshot({ path: "test-results/staff-access-mobile.png", fullPage: true });

  // The colleague, now without access, sees the no-access state.
  await page.getByRole("button", { name: "Sign out" }).click();
  await signInAs(page, base, colleague, password);
  await page.getByRole("alert").filter({ hasText: "no access to a staff workspace" }).waitFor();
  assert.deepEqual(errors, []);
});
