import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import { test } from "node:test";
import { initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { FieldValue, Timestamp, getFirestore } from "firebase-admin/firestore";
import { getStorage } from "firebase-admin/storage";
import { assignRoles, portalLinkFor } from "../support/staff.mjs";
import { assertFitsViewport, signInAs, startAppAndBrowser } from "../support/browser.mjs";
import { completeFields } from "../support/applications.mjs";

const run = randomUUID().slice(0, 8);
const password = randomUUID();

test("Membership reviews and Management approves an application; a returned applicant corrects and resubmits", { timeout: 240000 }, async t => {
  const app = initializeApp({ projectId: "demo-iia-uganda", storageBucket: "demo-iia-uganda.appspot.com" }, "browser-review-" + run);
  const db = getFirestore(app);
  const bucket = getStorage(app).bucket();
  const staff = async (label, roles) => {
    const email = `${label}-${run}@example.test`;
    const { uid } = await getAuth(app).createUser({ email, password });
    await assignRoles(app, uid, email, roles);
    return email;
  };
  const officer = await staff("officer", { membershipOfficer: null });
  const manager = await staff("manager", { management: null });

  /** A submitted application, written as the applicant's submission would leave it. */
  const seed = async (first, { paid, daysAgo }) => {
    const email = `${first.toLowerCase()}-${run}@example.test`;
    const { uid } = await getAuth(app).createUser({ email, emailVerified: true });
    const documents = {};
    for (const [kind, name, type, bytes] of [
      ["photo", "photo.jpg", "image/jpeg", Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 1])],
      ["academicCertificate", "degree.pdf", "application/pdf", Buffer.from("%PDF-1.7\n% degree")],
      ["refereeLetter", "reference.pdf", "application/pdf", Buffer.from("%PDF-1.7\n% reference")],
    ]) {
      const path = `applications/${uid}/${kind}-${run}`;
      await bucket.file(path).save(bytes, { contentType: type, resumable: false });
      documents[kind] = { path, name, size: bytes.length, contentType: type, uploadedAt: Timestamp.now() };
    }
    const invoiceNumber = `INV-T${run}-${first}`;
    await db.doc(`invoices/${invoiceNumber}`).set({ number: invoiceNumber, status: paid ? "paid" : "unpaid", totalUgx: 500000, currency: "UGX" });
    const submittedAt = Timestamp.fromMillis(Date.now() - daysAgo * 86_400_000);
    await db.doc(`applications/${uid}`).set({
      uid, email, state: "submitted", fields: { ...completeFields(), fullName: `${first} ${run}` }, documents,
      submittedAt, queuedAt: submittedAt, updatedAt: FieldValue.serverTimestamp(), invoiceNumber, invoicePath: "/invoices/none",
      payment: { status: paid ? "paid" : "unpaid", amountUgx: 500000 },
      history: [{ action: "submitted", at: submittedAt, by: { uid, email } }],
    });
    return { email, name: `${first} ${run}` };
  };
  const grace = await seed("Grace", { paid: true, daysAgo: 9 });
  const paul = await seed("Paul", { paid: false, daysAgo: 1 });

  const { base, browser } = await startAppAndBrowser(t, 3114, { IIA_APPLICATION_FEE_UGX: "500000" });
  await mkdir("test-results", { recursive: true });
  const errors = [];
  const watch = page => { page.on("pageerror", e => errors.push(e.message)); page.setDefaultTimeout(15000); return page; };

  // Membership officer, desktop: the overdue application is flagged; documents open; recommending needs every tick.
  const desk = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
  const page = watch(await desk.newPage());
  await signInAs(page, base, officer, password);
  await page.getByRole("button", { name: "Applications", exact: true }).click();
  await page.getByRole("heading", { name: "Membership applications", level: 1 }).waitFor();
  const graceRow = page.getByRole("listitem").filter({ hasText: grace.name });
  await graceRow.getByText("Over 7 days").waitFor();
  await assertFitsViewport(page);
  await page.screenshot({ path: "test-results/applications-queue-desktop.png", fullPage: true });
  await graceRow.getByRole("button", { name: `Open ${grace.name}'s application` }).click();
  await page.getByRole("heading", { name: grace.name, level: 2 }).waitFor();
  await page.getByText("Makerere University").waitFor();
  const [tab] = await Promise.all([desk.waitForEvent("page"), page.getByRole("button", { name: "Open Highest academic certificate" }).click()]);
  await tab.waitForURL(/^blob:/);
  await tab.close();
  const refused = await fetch(base + "/staff/application-document", { method: "POST", body: JSON.stringify({ id: "x", kind: "photo" }) });
  assert.deepEqual([refused.status, (await refused.json()).message], [400, "Sign in to continue."], "documents need a staff sign-in");
  const recommendButton = page.getByRole("button", { name: "Recommend approval" });
  assert.equal(await recommendButton.isDisabled(), true);
  for (const box of await page.getByRole("region", { name: "Review" }).getByRole("checkbox").all()) await box.check();
  await page.getByLabel("Review note").fill("Certificate verified with Makerere.");
  await page.screenshot({ path: "test-results/applications-review-desktop.png", fullPage: true });
  await recommendButton.click();
  await page.getByRole("status").filter({ hasText: `${grace.name}'s application was recommended` }).waitFor();

  // The officer returns Paul's application with a message for him.
  await page.getByRole("listitem").filter({ hasText: paul.name }).getByRole("button", { name: /^Open/ }).click();
  await page.getByRole("button", { name: "Return to applicant" }).click();
  await page.getByLabel(/What the applicant needs to correct/).fill("Please upload a signed reference letter.");
  await page.getByRole("button", { name: "Return to applicant" }).click();
  await page.getByRole("status").filter({ hasText: `${paul.name}'s application was returned` }).waitFor();

  // Management, phone: the overview counts it; approval adds Grace to the register; the Global file lists her.
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, acceptDownloads: true });
  const mobile = watch(await phone.newPage());
  await signInAs(mobile, base, manager, password);
  await mobile.getByText("Applications awaiting approval").waitFor();
  await mobile.getByRole("button", { name: "Applications", exact: true }).click();
  await mobile.getByRole("button", { name: /^Awaiting approval/ }).click();
  await mobile.getByRole("listitem").filter({ hasText: grace.name }).getByRole("button", { name: /^Open/ }).click();
  await mobile.getByText("Recommended by " + officer).waitFor();
  await assertFitsViewport(mobile);
  await mobile.screenshot({ path: "test-results/applications-approve-mobile.png", fullPage: true });
  await mobile.getByRole("button", { name: "Approve and add to register" }).click();
  await mobile.getByRole("status").filter({ hasText: `${grace.name} is now a member` }).waitFor();
  await mobile.getByRole("button", { name: /^Decided/ }).click();
  await mobile.getByRole("listitem").filter({ hasText: grace.name }).getByText(/IIAU-\d{4}-\d{5}/).waitFor();
  await assertFitsViewport(mobile);
  await mobile.screenshot({ path: "test-results/applications-decided-mobile.png", fullPage: true });
  await mobile.getByLabel("Include members sent before (nothing is marked)").check();
  const [download] = await Promise.all([mobile.waitForEvent("download"), mobile.getByRole("button", { name: "Download for IIA Global (CSV)" }).click()]);
  assert.match(download.suggestedFilename(), /^iia-global-registration-\d{4}-\d{2}-\d{2}\.csv$/);
  assert.ok((await readFile(await download.path(), "utf8")).includes(grace.name));
  const member = await db.collection("members").where("email", "==", grace.email).get();
  assert.equal(member.size, 1);

  // Paul signs in, sees what to correct, and resubmits.
  const applicant = watch(await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage());
  await applicant.goto(base + "/apply");
  await applicant.getByLabel("Email address").fill(paul.email);
  await applicant.getByRole("button", { name: "Email me a link to apply" }).click();
  await applicant.getByRole("heading", { name: "Check your email" }).waitFor();
  let link = null;
  for (let i = 0; i < 40 && !link; i++) {
    link = (await portalLinkFor(app, paul.email, "application.signIn")).link;
    if (!link) await new Promise(r => setTimeout(r, 250));
  }
  const url = new URL(link);
  await applicant.goto(base + url.pathname + url.search);
  const note = applicant.getByRole("note", { name: "Correction requested" });
  await note.getByText("Please upload a signed reference letter.").waitFor();
  await assertFitsViewport(applicant);
  await applicant.screenshot({ path: "test-results/applications-returned-mobile.png", fullPage: true });
  await applicant.getByRole("button", { name: "Resubmit application" }).click();
  await applicant.getByRole("heading", { name: "Application submitted" }).waitFor();

  assert.deepEqual(errors, []);
});
