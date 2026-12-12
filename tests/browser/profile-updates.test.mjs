import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { test } from "node:test";
import { initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import { addMemberWithEmail } from "../support/events.mjs";
import { assignRoles, portalLinkFor } from "../support/staff.mjs";
import { assertFitsViewport, signInAs, startAppAndBrowser } from "../support/browser.mjs";

const run = randomUUID().slice(0, 8);
const password = randomUUID();

test("members edit their details; the Membership officer approves a new name and email", { timeout: 180000 }, async t => {
  const app = initializeApp({ projectId: "demo-iia-uganda" }, "browser-profile-" + run);
  const email = `catherine-${run}@example.test`;
  const newEmail = `c.nalwoga-${run}@example.test`;
  await addMemberWithEmail(app, { globalId: "GC-" + run, email, name: "Catherine Nalwoga", paidThrough: "2027-05-31" });
  const officer = `membership-${run}@example.test`;
  const { uid } = await getAuth(app).createUser({ email: officer, password });
  await assignRoles(app, uid, officer, { membershipOfficer: null });

  const { base, browser } = await startAppAndBrowser(t, 3109);
  const local = link => { const url = new URL(link); return base + url.pathname + url.search; };
  const waitFor = async find => {
    for (let i = 0; i < 40; i++) { const value = await find(); if (value) return value; await new Promise(r => setTimeout(r, 250)); }
    throw new Error("Timed out waiting for queued mail");
  };
  const signInLink = async to => local(await waitFor(async () => (await portalLinkFor(app, to)).link));
  const confirmLink = async to => local(await waitFor(async () => {
    const mail = await getFirestore(app).collection("mail").where("to", "==", to).get();
    const text = mail.docs.find(d => d.get("category") === "portal.emailConfirm")?.get("message.text");
    return text?.match(/https?:\/\/\S+/)[0];
  }));
  await mkdir("test-results", { recursive: true });
  const errors = [];

  // Desktop: the member signs in and changes their phone at once.
  const desktop = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await desktop.newPage();
  page.on("pageerror", e => errors.push(e.message));
  page.setDefaultTimeout(12000);
  await page.goto(base + "/portal");
  await page.getByLabel("Email address").fill(email);
  await page.getByRole("button", { name: "Email me a sign-in link" }).click();
  await page.getByRole("heading", { name: "Check your email" }).waitFor();
  await page.goto(await signInLink(email));
  await page.getByRole("heading", { name: "Catherine Nalwoga" }).waitFor();

  await page.getByRole("button", { name: "Edit details" }).click();
  const form = page.getByRole("form", { name: "Edit your details" });
  await form.getByLabel("Phone").fill("+256 701 555 010");
  await form.getByRole("button", { name: "Save changes" }).click();
  await page.getByRole("status").filter({ hasText: "Your phone has been updated." }).waitFor();
  await page.getByRole("region", { name: "Your details" }).getByText("+256 701 555 010").waitFor();

  // A bad phone number is explained; then a new name and email are requested.
  await page.getByRole("button", { name: "Edit details" }).click();
  await form.getByLabel("Phone").fill("call the office");
  await form.getByRole("button", { name: "Save changes" }).click();
  await form.getByRole("alert").filter({ hasText: "enter a phone number" }).waitFor();
  await form.getByLabel("Phone").fill("+256 701 555 010");
  await form.getByLabel("Full name").fill("Catherine Nalwoga Kato");
  await form.getByLabel("Email").fill(newEmail);
  await form.getByRole("button", { name: "Save changes" }).click();
  await page.getByRole("status").filter({ hasText: `We sent a link to ${newEmail}` }).waitFor();
  const banner = page.getByRole("note", { name: "Change request" });
  await banner.getByText(`Open the link we emailed to ${newEmail}`).waitFor();
  await page.getByRole("heading", { name: "Catherine Nalwoga", exact: true }).waitFor();

  // Opening the confirmation link sends the change for review.
  await page.goto(await confirmLink(newEmail));
  await page.getByRole("status").filter({ hasText: `${newEmail} is confirmed.` }).waitFor();
  assert.equal(new URL(page.url()).search, "", "the confirmation code is removed from the address bar");
  await banner.getByText("The Membership officer is reviewing it.").waitFor();
  await page.getByRole("button", { name: "Edit details" }).click();
  await form.getByText("Name and email are locked while your change request is waiting.").waitFor();
  assert.equal(await form.getByLabel("Full name").getAttribute("readonly"), "");
  await form.getByRole("button", { name: "Cancel" }).click();
  await assertFitsViewport(page);
  await page.screenshot({ path: "test-results/profile-member-desktop.png", fullPage: true });

  // Phone: the Membership officer reviews and approves the change.
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const staff = await phone.newPage();
  staff.on("pageerror", e => errors.push(e.message));
  staff.setDefaultTimeout(12000);
  await signInAs(staff, base, officer, password);
  await staff.getByRole("button", { name: "Members", exact: true }).click();
  await staff.getByRole("heading", { name: "Members", exact: true }).waitFor();
  const panel = staff.getByRole("region", { name: /Profile change requests/ });
  const item = panel.getByRole("listitem", { name: "Profile change for Catherine Nalwoga" });
  await item.getByText(newEmail).waitFor();
  await item.getByText("Catherine Nalwoga Kato").waitFor();
  await item.getByRole("button", { name: "Turn down" }).click();
  await item.getByRole("button", { name: "Confirm turn down" }).click();
  assert.equal(await staff.getByRole("status").filter({ hasText: "was not approved" }).count(), 0, "a reason is required");
  await item.getByRole("button", { name: "Cancel" }).click();
  await assertFitsViewport(staff);
  await staff.screenshot({ path: "test-results/profile-officer-mobile.png", fullPage: true });
  await item.getByRole("button", { name: "Approve change" }).click();
  await staff.getByRole("status").filter({ hasText: "Catherine Nalwoga Kato's record has been updated." }).waitFor();
  // Other suites may leave requests of their own, so check only this member's.
  await item.waitFor({ state: "detached" });
  await panel.getByRole("listitem").filter({ hasText: "Catherine Nalwoga" }).filter({ hasText: "Approved" }).waitFor();

  // Phone: the member signs in with the new email and sees the new name.
  const member = await phone.newPage();
  member.on("pageerror", e => errors.push(e.message));
  member.setDefaultTimeout(12000);
  await member.goto(base + "/portal");
  await member.getByLabel("Email address").fill(newEmail);
  await member.getByRole("button", { name: "Email me a sign-in link" }).click();
  await member.getByRole("heading", { name: "Check your email" }).waitFor();
  await member.goto(await signInLink(newEmail));
  await member.getByRole("heading", { name: "Catherine Nalwoga Kato" }).waitFor();
  await member.getByRole("region", { name: "Your details" }).getByText(newEmail).waitFor();
  await member.getByRole("button", { name: "Edit details" }).click();
  await assertFitsViewport(member);
  await member.screenshot({ path: "test-results/profile-member-mobile.png", fullPage: true });

  assert.deepEqual(errors, []);
});
