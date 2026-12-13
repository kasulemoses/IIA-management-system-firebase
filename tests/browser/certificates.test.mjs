import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { test } from "node:test";
import { initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { FieldValue, Timestamp, getFirestore } from "firebase-admin/firestore";
import { addMemberWithEmail, publishEvent } from "../support/events.mjs";
import { assignRoles, portalLinkFor } from "../support/staff.mjs";
import { assertFitsViewport, signInAs, startAppAndBrowser } from "../support/browser.mjs";

const run = randomUUID().slice(0, 8);
const password = randomUUID();

test("after an event, the events team issues certificates; attendees open, verify and see their CPD", { timeout: 240000 }, async t => {
  const app = initializeApp({ projectId: "demo-iia-uganda" }, "browser-certificates-" + run);
  const db = getFirestore(app);
  const slug = "cpd-forum-" + run;
  const title = "CPD forum " + run;
  await publishEvent(app, slug, { title, format: "inPerson", cpdHours: 6 });
  const officer = `events-${run}@example.test`;
  const { uid } = await getAuth(app).createUser({ email: officer, password });
  await assignRoles(app, uid, officer, { eventsOfficer: null });
  const kato = `kato-${run}@example.test`;
  const joan = `joan-${run}@example.test`;
  await addMemberWithEmail(app, { globalId: "KF-" + run, email: kato, name: "Kato Free" });
  await addMemberWithEmail(app, { globalId: "JP-" + run, email: joan, name: "Joan Unpaid" });

  const { base, browser } = await startAppAndBrowser(t, 3119);
  await mkdir("test-results", { recursive: true });
  const errors = [];
  const watch = page => { page.on("pageerror", e => errors.push(e.message)); page.setDefaultTimeout(15000); return page; };
  assert.equal((await fetch(base + "/api/cron/certificates")).status, 401, "the schedule needs its secret");

  // Two people register through the public form, and both are checked in at a desk.
  const desk = watch(await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage());
  const register = async (ticket, name, email, certificateName = "") => {
    await desk.goto(`${base}/events/${slug}/register`);
    await desk.getByRole("radio", { name: ticket }).check();
    await desk.getByLabel("Full name").fill(name);
    if (certificateName) await desk.getByLabel(/Name on certificate/).fill(certificateName);
    await desk.getByLabel("Email", { exact: true }).fill(email);
    await desk.getByLabel("Phone", { exact: true }).fill("+256 772 333 444");
    await desk.getByLabel("Organisation", { exact: true }).fill("Example Audit Ltd");
    await desk.getByLabel(/I confirm these details/).check();
    await desk.getByRole("button", { name: /^Register/ }).click();
    await desk.getByRole("link", { name: "View your ticket" }).waitFor();
  };
  await register(/Student/, "Kato Free", kato, "Kato Mukasa Free");
  await register(/Non-member/, "Joan Unpaid", joan);
  for (const entry of (await db.collection(`eventRegistrations/${slug}/entries`).get()).docs) {
    await entry.ref.update({ checkedIn: true, checkIn: { at: FieldValue.serverTimestamp(), by: { uid: "desk", email: "desk@example.test" }, desk: "Desk 1", admittedUnpaid: false } });
  }
  // The event ended yesterday.
  const ended = new Date(Date.now() - 864e5);
  await db.doc(`publicEvents/${slug}`).update({ startsAt: Timestamp.fromDate(new Date(ended.getTime() - 8 * 36e5)), endsAt: Timestamp.fromDate(ended) });

  // Events officer, desktop: one certificate due, one waiting for payment; issue now.
  await signInAs(desk, base, officer, password);
  await desk.getByRole("button", { name: "Registrations", exact: true }).click();
  await desk.getByRole("button", { name: title }).click();
  await desk.getByRole("button", { name: "Report", exact: true }).click();
  const panel = desk.getByRole("region", { name: "Certificates of attendance" });
  const tile = label => panel.locator(".report-tile").filter({ has: desk.getByText(label, { exact: true }) }).locator(".report-value");
  await panel.getByText("Each carries 6 hours of CPD.", { exact: false }).waitFor();
  assert.deepEqual([await tile("Issued").textContent(), await tile("Waiting for payment").textContent(), await tile("Due now").textContent()], ["0", "1", "1"]);
  await panel.getByRole("button", { name: "Issue certificates now" }).click();
  await panel.getByRole("status").filter({ hasText: "1 certificate issued and emailed." }).waitFor();
  await desk.waitForFunction(() => [...document.querySelectorAll("#certificates-heading ~ dl .report-value")].map(e => e.textContent).join() === "1,1,0");
  assert.equal(await panel.getByRole("button", { name: "Issue certificates now" }).count(), 0, "nothing left to issue");
  await assertFitsViewport(desk);
  await panel.screenshot({ path: "test-results/certificates-staff-desktop.png" });

  // Kato, phone: the emailed certificate, then a third party checks it.
  const phone = watch(await (await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })).newPage());
  const mail = (await db.collection("mail").where("to", "==", kato).get()).docs.find(d => d.get("category") === "certificate.issued");
  const path = new URL(mail.get("message.text").match(/https?:\/\/\S+\/certificates\/[\w-]{32}/)[0]).pathname;
  await phone.goto(base + path);
  await phone.getByRole("heading", { name: "Certificate of attendance" }).waitFor();
  await phone.getByText("Kato Mukasa Free").waitFor();
  await phone.getByText("6 hours of Continuing Professional Development (CPD)").waitFor();
  const verification = phone.getByRole("region", { name: "Verification" });
  const number = (await verification.locator("dd").nth(0).textContent()).trim();
  const code = (await verification.locator("dd").nth(1).textContent()).trim();
  await assertFitsViewport(phone);
  await phone.screenshot({ path: "test-results/certificate-mobile.png", fullPage: true });
  await desk.goto(base + path);
  await desk.getByText("Kato Mukasa Free").waitFor();
  await assertFitsViewport(desk);
  await desk.screenshot({ path: "test-results/certificate-desktop.png", fullPage: true });
  await phone.goto(base + "/verify");
  await phone.getByLabel("Letter or certificate number").fill(number);
  await phone.getByLabel("Verification code").fill(code);
  await phone.getByRole("button", { name: "Check", exact: true }).click();
  const result = phone.getByRole("region", { name: "Verification result" });
  await result.getByText("IIA Uganda issued this certificate of attendance.").waitFor();
  await result.getByText(title).waitFor();

  // Kato's portal, phone: CPD for the year and the certificate.
  const signIn = async (page, email, name) => {
    await page.goto(base + "/portal");
    await page.getByLabel("Email address").fill(email);
    await page.getByRole("button", { name: "Email me a sign-in link" }).click();
    await page.getByRole("heading", { name: "Check your email" }).waitFor();
    let link = null;
    for (let i = 0; i < 40 && !link; i++) { link = (await portalLinkFor(app, email)).link; if (!link) await new Promise(r => setTimeout(r, 250)); }
    const url = new URL(link);
    await page.goto(base + url.pathname + url.search);
    await page.getByRole("heading", { name }).waitFor();
  };
  await signIn(phone, kato, "Kato Free");
  const cpd = phone.getByRole("region", { name: "CPD and certificates" });
  await cpd.getByText(`${title} ·`, { exact: false }).waitFor();
  await cpd.getByRole("button", { name: `Certificate for ${title}` }).waitFor();
  await assertFitsViewport(phone);
  await cpd.screenshot({ path: "test-results/cpd-portal-mobile.png" });
  await cpd.getByRole("button", { name: `Certificate for ${title}` }).click();
  await phone.waitForURL(/\/certificates\//);
  await phone.getByText("Kato Mukasa Free").waitFor();

  // Joan, phone: attended but unpaid, so told the certificate follows payment.
  const joanPage = watch(await (await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })).newPage());
  await signIn(joanPage, joan, "Joan Unpaid");
  await joanPage.getByText("Your certificate of attendance and CPD hours are issued once your payment is confirmed.").waitFor();
  await joanPage.getByRole("region", { name: "CPD and certificates" }).getByText("No CPD recorded yet.", { exact: false }).waitFor();

  assert.deepEqual(errors, []);
});
