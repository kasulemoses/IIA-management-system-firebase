import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import { test } from "node:test";
import { initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore, Timestamp } from "firebase-admin/firestore";
import { assignRoles } from "../support/staff.mjs";
import { addMemberWithEmail, kampalaLocal, publishEvent } from "../support/events.mjs";
import { assertFitsViewport, signInAs, startAppAndBrowser } from "../support/browser.mjs";

const run = randomUUID().slice(0, 8);
const password = randomUUID();
const kampala = days => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Kampala" }).format(new Date(Date.now() + days * 86_400_000));

test("staff view, download and print the reports their roles allow", { timeout: 240000 }, async t => {
  const app = initializeApp({ projectId: "demo-iia-uganda" }, "browser-reports-" + run);
  const db = getFirestore(app);
  const account = async (label, roles) => {
    const email = `${label}-${run}@example.test`;
    const { uid } = await getAuth(app).createUser({ email, password });
    await assignRoles(app, uid, email, roles);
    return email;
  };
  const manager = await account("manager", { management: null });
  const finance = await account("finance", { financeOfficer: null });
  const officer = await account("membership", { membershipOfficer: null });
  await addMemberWithEmail(app, { globalId: "RB-" + run, email: `rb-${run}@example.test`, name: `Grace Report ${run}`, paidThrough: kampala(12) });
  const receipt = `RCT-T-${run}`;
  await db.doc(`receipts/${receipt}`).set({
    number: receipt, issuedAt: Timestamp.now(), invoiceNumber: "INV-T-" + run, receivedFrom: { name: "Report Payer " + run },
    amountUgx: 175000, method: "mtn", reference: "MP-" + run, category: "events",
  });
  const slug = "report-ui-" + run;
  const title = "Reports summit " + run;
  await publishEvent(app, slug, { title, capacity: 80, startLocal: kampalaLocal(3, 9), endLocal: kampalaLocal(3, 17) });
  await db.doc(`eventRegistrations/${slug}`).set({ registered: 5 });

  const { base, browser } = await startAppAndBrowser(t, 3112);
  await mkdir("test-results", { recursive: true });
  const errors = [];
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
  const page = await context.newPage();
  page.on("pageerror", e => errors.push(e.message));
  page.setDefaultTimeout(15000);
  const options = page.getByRole("form", { name: "Report options" });
  const reportChoices = async () => { await options.getByLabel("Report").waitFor(); return options.getByLabel("Report").locator("option").allTextContents(); };

  // Management, desktop: member list on screen, downloaded for Excel, then payments printed.
  await signInAs(page, base, manager, password);
  await page.getByRole("button", { name: "Reports", exact: true }).click();
  assert.deepEqual(await reportChoices(), ["Member list", "Expiring memberships", "Payments received", "Events"]);
  await options.getByRole("button", { name: "Show report" }).click();
  const memberList = page.getByRole("region", { name: "Member list" });
  await memberList.getByRole("table", { name: /^Members \(/ }).getByRole("row").filter({ hasText: `Grace Report ${run}` }).waitFor();
  const [download] = await Promise.all([page.waitForEvent("download"), options.getByRole("button", { name: "Download for Excel (CSV)" }).click()]);
  assert.match(download.suggestedFilename(), /^iia-members-all-\d{4}-\d{2}-\d{2}\.csv$/);
  const csv = await readFile(await download.path(), "utf8");
  assert.ok(csv.startsWith("﻿IIA Global ID,Name,") && csv.includes(`RB-${run},Grace Report ${run},Active,`));
  await assertFitsViewport(page);
  await page.screenshot({ path: "test-results/reports-members-desktop.png", fullPage: true });

  await options.getByLabel("Report").selectOption({ label: "Payments received" });
  await options.getByRole("button", { name: "Show report" }).click();
  const payments = page.getByRole("region", { name: "Payments received" });
  await payments.getByRole("table", { name: "Receipts" }).getByRole("row").filter({ hasText: receipt }).getByText("UGX 175,000").waitFor();
  await page.emulateMedia({ media: "print" });
  assert.equal(await options.isVisible(), false, "the options are not printed");
  assert.equal(await page.getByRole("navigation", { name: "Staff workspaces" }).isVisible(), false);
  await payments.getByText("IIA Uganda", { exact: true }).waitFor();
  await page.screenshot({ path: "test-results/reports-payments-print.png", fullPage: true });
  await page.emulateMedia({ media: "screen" });
  await page.getByRole("button", { name: "Sign out" }).click();

  // Finance, phone: money and events only; a period that is too long is refused.
  await page.setViewportSize({ width: 390, height: 844 });
  await signInAs(page, base, finance, password);
  await page.getByRole("button", { name: "Reports", exact: true }).click();
  assert.deepEqual(await reportChoices(), ["Payments received", "Events"]);
  await options.getByLabel("From").fill(kampala(-400));
  await options.getByRole("button", { name: "Show report" }).click();
  await page.getByRole("alert").filter({ hasText: "A report can cover up to 366 days." }).waitFor();
  await options.getByLabel("Report").selectOption({ label: "Events" });
  await options.getByRole("button", { name: "Show report" }).click();
  const eventRow = page.getByRole("region", { name: "Events" }).getByRole("row").filter({ hasText: title });
  await eventRow.getByText("5 / 80").waitFor();
  await assertFitsViewport(page);
  await page.screenshot({ path: "test-results/reports-events-mobile.png", fullPage: true });
  await page.getByRole("button", { name: "Sign out" }).click();

  // Membership, phone: expiring memberships include the member due in 12 days.
  await signInAs(page, base, officer, password);
  await page.getByRole("button", { name: "Reports", exact: true }).click();
  assert.deepEqual(await reportChoices(), ["Member list", "Expiring memberships"]);
  await options.getByLabel("Report").selectOption({ label: "Expiring memberships" });
  await options.getByLabel("Look ahead").selectOption({ label: "30 days" });
  await options.getByRole("button", { name: "Show report" }).click();
  await page.getByRole("region", { name: "Expiring memberships" }).getByRole("row").filter({ hasText: `Grace Report ${run}` }).waitFor();
  await assertFitsViewport(page);
  await page.screenshot({ path: "test-results/reports-expiring-mobile.png", fullPage: true });

  assert.deepEqual(errors, []);
});
