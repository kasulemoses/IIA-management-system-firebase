import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import { test } from "node:test";
import { initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { FieldValue, getFirestore } from "firebase-admin/firestore";
import { assignRoles } from "../support/staff.mjs";
import { publishEvent } from "../support/events.mjs";
import { assertFitsViewport, signInAs, startAppAndBrowser } from "../support/browser.mjs";

const run = randomUUID().slice(0, 8);
const password = randomUUID();

test("staff read an event report, Finance sees income, and the attendee list downloads for Excel", { timeout: 180000 }, async t => {
  const app = initializeApp({ projectId: "demo-iia-uganda" }, "browser-reports-" + run);
  const db = getFirestore(app);
  const slug = "report-event-" + run;
  const title = "Reporting forum " + run;
  const quiet = "Quiet seminar " + run;
  await publishEvent(app, slug, { title, format: "inPerson" });
  await publishEvent(app, "quiet-" + run, { title: quiet, format: "inPerson" });
  const account = async (label, roles) => {
    const email = `${label}-${run}@example.test`;
    const { uid } = await getAuth(app).createUser({ email, password });
    await assignRoles(app, uid, email, roles);
    return email;
  };
  const officer = await account("officer", { eventsOfficer: null });
  const finance = await account("finance", { financeOfficer: null });
  const editor = await account("editor", { websiteEditor: null });

  const { base, browser } = await startAppAndBrowser(t, 3106);
  const errors = [];
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.on("pageerror", e => errors.push(e.message));
  page.setDefaultTimeout(12000);
  await mkdir("test-results", { recursive: true });

  // Two people register through the public form.
  const register = async (ticket, name, organisation) => {
    await page.goto(`${base}/events/${slug}/register`);
    await page.getByRole("radio", { name: ticket }).check();
    await page.getByLabel("Full name").fill(name);
    await page.getByLabel("Email", { exact: true }).fill(`${name.split(" ")[0].toLowerCase()}-${run}@example.test`);
    await page.getByLabel("Phone", { exact: true }).fill("+256 772 333 444");
    await page.getByLabel("Organisation", { exact: true }).fill(organisation);
    await page.getByLabel(/I confirm these details/).check();
    await page.getByRole("button", { name: /^Register/ }).click();
    await page.getByRole("link", { name: "View your ticket" }).waitFor();
  };
  await register(/Non-member/, "Joan Paid", "Uganda Revenue Authority");
  await register(/Student/, "Kato Free", "Makerere University");

  // Test data: Joan's payment approved by MTN, Kato checked in at a desk.
  const entries = await db.collection(`eventRegistrations/${slug}/entries`).get();
  const joan = entries.docs.find(d => d.get("attendee.fullName") === "Joan Paid");
  const kato = entries.docs.find(d => d.get("attendee.fullName") === "Kato Free");
  const receiptNumber = "RCT-TEST-" + run;
  await db.doc(`receipts/${receiptNumber}`).set({ method: "mtn", amountUgx: 200000 });
  await joan.ref.update({ "payment.status": "paid", receiptNumber });
  await kato.ref.update({ checkedIn: true, checkIn: { at: FieldValue.serverTimestamp(), by: { uid: "desk", email: "desk@example.test" }, desk: "Desk 2", admittedUnpaid: false } });

  // Events officer on a phone: attendance figures, no income.
  await signInAs(page, base, officer, password);
  await page.getByRole("button", { name: "Registrations", exact: true }).click();
  await page.getByRole("button", { name: quiet }).click();
  await page.getByRole("button", { name: "Report", exact: true }).click();
  await page.getByText("Nobody has registered yet, so there is nothing to report.").waitFor();
  await page.getByRole("button", { name: "All events" }).click();
  await page.getByRole("button", { name: title }).click();
  await page.getByRole("button", { name: "Report", exact: true }).click();
  const report = page.getByRole("region", { name: "Event report" });
  const tile = label => report.locator(".report-tile").filter({ has: page.getByText(label, { exact: true }) }).locator(".report-value");
  await tile("Registered").waitFor();
  assert.equal(await tile("Registered").textContent(), "2");
  assert.equal(await tile("Checked in").textContent(), "1");
  assert.equal(await tile("Not yet checked in").textContent(), "1");
  assert.equal(await tile("Paid").textContent(), "1");
  assert.equal(await report.getByRole("heading", { name: "Income" }).count(), 0, "events officers do not see income");
  await report.getByRole("table", { name: "Largest organisations" }).getByText("Uganda Revenue Authority").waitFor();
  await assertFitsViewport(page);
  await page.screenshot({ path: "test-results/event-report-mobile.png", fullPage: true });
  await page.getByRole("button", { name: "Sign out" }).click();

  // Editors have no registrations or reports.
  await signInAs(page, base, editor, password);
  await page.getByRole("heading", { name: "Event workspace" }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Registrations", exact: true }).count(), 0);
  await page.getByRole("button", { name: "Sign out" }).click();

  // Finance on a desktop: income by method, then the Excel download.
  await page.setViewportSize({ width: 1280, height: 900 });
  await signInAs(page, base, finance, password);
  await page.getByRole("button", { name: "Registrations", exact: true }).click();
  await page.getByRole("button", { name: title }).click();
  await page.getByRole("button", { name: "Report", exact: true }).click();
  await report.getByRole("heading", { name: "Income" }).waitFor();
  assert.equal(await tile("Received").textContent(), "UGX 200,000");
  assert.equal(await tile("Outstanding").textContent(), "UGX 0");
  await report.getByRole("table", { name: "Received by payment method" }).getByText("MTN Mobile Money").waitFor();
  await assertFitsViewport(page);
  await page.screenshot({ path: "test-results/event-report-desktop.png", fullPage: true });

  // Printing hides the workspace controls.
  await page.emulateMedia({ media: "print" });
  assert.equal(await page.getByRole("navigation", { name: "Staff workspaces" }).isVisible(), false);
  assert.equal(await page.getByRole("button", { name: "Print" }).isVisible(), false);
  await page.emulateMedia({ media: "screen" });

  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download attendee list (Excel CSV)" }).click(),
  ]);
  assert.equal(download.suggestedFilename(), `${slug}-attendees.csv`);
  const csv = await readFile(await download.path(), "utf8");
  assert.ok(csv.startsWith("﻿Full name,"));
  assert.match(csv, /\r\nJoan Paid,Joan Paid,.*,Paid,INV-\d{4}-\d{6},RCT-TEST-/);
  assert.match(csv, /\r\nKato Free,.*,Desk 2\r\n/);

  assert.deepEqual(errors, []);
});
