import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { test } from "node:test";
import { initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { assignRoles } from "../support/staff.mjs";
import { addMember } from "../support/events.mjs";
import { assertFitsViewport, signInAs, startAppAndBrowser } from "../support/browser.mjs";

const run = randomUUID().slice(0, 8);
const password = randomUUID();

test("Membership imports a register file, reviews problem rows, and Management approves corrections", { timeout: 180000 }, async t => {
  const app = initializeApp({ projectId: "demo-iia-uganda" }, "browser-members-" + run);
  const account = async (label, roles) => {
    const email = `${label}-${run}@example.test`;
    const { uid } = await getAuth(app).createUser({ email, password });
    await assignRoles(app, uid, email, roles);
    return email;
  };
  const officer = await account("membership", { membershipOfficer: null });
  const manager = await account("manager", { management: null });
  const finance = await account("finance", { financeOfficer: null });
  await addMember(app, "TAKEN-" + run, "active");

  const { base, browser } = await startAppAndBrowser(t, 3107);
  const errors = [];
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.on("pageerror", e => errors.push(e.message));
  page.setDefaultTimeout(12000);
  await mkdir("test-results", { recursive: true });

  const csv = [
    "source_record_id,global_member_id,member_status,full_name,email,phone,organisation,category,paid_through",
    `H-${run},GH-${run},Active,Harriet Nabukenya,harriet-${run}@example.test,+256 772 100200,Audit Office,Professional,2027-05-31`,
    `I-${run},GI-${run},Unknown,Ivan Mugerwa,ivan-${run}@example.test,,,Professional,`,
    `L-${run},TAKEN-${run},active,Lydia Clash,,,,,`,
  ].join("\n");

  // Membership officer on a desktop: preview, import, correct one row, leave one out.
  await signInAs(page, base, officer, password);
  await page.getByRole("button", { name: "Members", exact: true }).click();
  await page.getByRole("heading", { name: "Members", exact: true }).waitFor();
  await page.getByText("No rows are waiting for review.").waitFor();
  await page.getByLabel("Member CSV").setInputFiles({ name: "members.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
  await page.getByRole("button", { name: "Preview CSV" }).click();
  await page.getByText("1 ready to add · 0 already present · 2 to set aside for review").waitFor();
  await page.getByRole("button", { name: "Import file" }).click();
  await page.getByRole("status").filter({ hasText: "Import complete: 1 added, 0 already present, 2 set aside for review." }).waitFor();

  const queue = page.getByRole("region", { name: /Rows to review/ });
  const ivan = queue.getByRole("listitem", { name: /Ivan Mugerwa/ });
  await ivan.getByText("Status needs mapping").waitFor();
  await ivan.getByRole("button", { name: "Correct row" }).click();
  await ivan.getByLabel("Status").selectOption({ label: "Active" });
  await ivan.getByLabel("Paid through").fill("2027-05-31");
  await ivan.getByRole("button", { name: "Send correction for approval" }).click();
  await page.getByRole("status").filter({ hasText: "sent for approval" }).waitFor();
  const pendingIvan = page.getByRole("listitem", { name: /Correction for row 2: Ivan Mugerwa/ });
  await pendingIvan.getByText("Waiting for a second person to approve.").waitFor();
  assert.equal(await pendingIvan.getByRole("button", { name: "Approve correction" }).count(), 0);

  const lydia = queue.getByRole("listitem", { name: /Lydia Clash/ });
  await lydia.getByText("Global ID is linked to another record").waitFor();
  await lydia.getByRole("button", { name: "Leave out" }).click();
  await lydia.getByRole("button", { name: "Leave out of register" }).click();
  assert.equal(await page.getByRole("status").filter({ hasText: "left out" }).count(), 0, "a reason is required");
  await lydia.getByLabel("Reason for leaving this row out").fill("Same person as the existing member record");
  await lydia.getByRole("button", { name: "Leave out of register" }).click();
  await page.getByRole("status").filter({ hasText: "was left out of the register" }).waitFor();
  await page.getByText("No rows are waiting for review.").waitFor();

  const register = page.getByRole("region", { name: "Member register" });
  await register.getByLabel("Name, email or Global ID").fill("harriet nab");
  await register.getByRole("button", { name: "Search" }).click();
  const harriet = register.getByRole("list", { name: "Members" }).getByRole("listitem").filter({ hasText: "Harriet Nabukenya" });
  await harriet.getByText("Paid through 31 May 2027").waitFor();
  assert.equal(await register.getByRole("list", { name: "Members" }).getByRole("listitem").count(), 1, "only the match is listed");
  await assertFitsViewport(page);
  await page.screenshot({ path: "test-results/members-officer-desktop.png", fullPage: true });
  await page.getByRole("button", { name: "Sign out" }).click();

  // Finance has no member workspace.
  await signInAs(page, base, finance, password);
  await page.getByRole("button", { name: "Payments", exact: true }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Members", exact: true }).count(), 0);
  await page.getByRole("button", { name: "Sign out" }).click();

  // Management on a phone: no import, approves the correction.
  await page.setViewportSize({ width: 390, height: 844 });
  await signInAs(page, base, manager, password);
  await page.getByRole("button", { name: "Members", exact: true }).click();
  const toApprove = page.getByRole("listitem", { name: /Correction for row 2: Ivan Mugerwa/ });
  await toApprove.getByRole("button", { name: "Approve correction" }).waitFor();
  assert.equal(await page.getByRole("heading", { name: "Import members" }).count(), 0);
  assert.equal(await toApprove.locator(".changed").count(), 2, "status and paid-through are highlighted");
  await assertFitsViewport(page);
  await page.screenshot({ path: "test-results/members-manager-mobile.png", fullPage: true });
  await toApprove.getByRole("button", { name: "Approve correction" }).click();
  await page.getByRole("status").filter({ hasText: "Ivan Mugerwa is now in the register." }).waitFor();
  await page.getByText("No corrections are awaiting approval.").waitFor();
  await page.getByLabel("Name, email or Global ID").fill(`GI-${run}`);
  await page.getByRole("button", { name: "Search" }).click();
  await page.getByRole("list", { name: "Members" }).getByText("Ivan Mugerwa").waitFor();
  await page.getByLabel("Name, email or Global ID").fill("Nobody Here");
  await page.getByRole("button", { name: "Search" }).click();
  await page.getByText("No member matches that search.").waitFor();

  assert.deepEqual(errors, []);
});
