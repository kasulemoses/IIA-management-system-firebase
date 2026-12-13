import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { test } from "node:test";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import { adminApp } from "../../src/lib/firebase/admin.ts";
import { approvePayment, receiptByToken, recordPayment } from "../../src/features/payments/service.ts";
import { ticketByToken } from "../../src/features/check-in/service.ts";
import { memberPortal, openMyDocument, requestSignInLink } from "../../src/features/portal/service.ts";
import { invoiceByToken, registerForEvent } from "../../src/features/registrations/service.ts";
import { addMemberWithEmail, publishEvent } from "../support/events.mjs";
import { idToken, idTokenFromLink, portalLinkFor, signInWith } from "../support/staff.mjs";

if (process.env.FIRESTORE_EMULATOR_HOST !== "127.0.0.1:8080" || process.env.FIREBASE_AUTH_EMULATOR_HOST !== "127.0.0.1:9099") {
  throw new Error("Run this suite using the documented Firebase emulators:exec command.");
}
process.env.FIREBASE_PROJECT_ID = "demo-iia-uganda";
const run = randomUUID().slice(0, 8);
const app = adminApp();
const db = getFirestore(app);
const sha256 = value => createHash("sha256").update(value).digest("hex");
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Kampala" }).format(new Date());

test("members sign in with an emailed link and see their standing, details, tickets, invoices and receipts", async () => {
  const email = `portal-${run}@example.test`;
  const globalId = "GP-" + run;
  await addMemberWithEmail(app, { globalId, email, name: "Patricia Portal", paidThrough: "2027-03-31" });
  const slug = "portal-" + run;
  const other = "portal-other-" + run;
  await publishEvent(app, slug, { title: "Portal day " + run });
  await publishEvent(app, other, { title: "Not mine " + run });
  const registration = await registerForEvent(slug, {
    ticketId: "t-member", fullName: "Patricia Portal", certificateName: "", email: email.toUpperCase(), phone: "+256 772 000111",
    organisation: "Example Audit Ltd", jobTitle: "", memberNumber: globalId, attendance: "inPerson", invoiceOrganisation: false,
    consent: true, website: "",
  });

  // Asking for a link: only register addresses get one, at most once a minute, and the answer never says which.
  await assert.rejects(requestSignInLink("not-an-email"), /valid email address/);
  await requestSignInLink(` ${email.toUpperCase()} `);
  await requestSignInLink(email);
  const stranger = `stranger-${run}@example.test`;
  await requestSignInLink(stranger);
  const { link, count } = await portalLinkFor(app, email);
  assert.equal(count, 1, "a second request within a minute sends nothing");
  assert.equal((await portalLinkFor(app, stranger)).count, 0);
  assert.equal((await db.doc(`portalSignIn/${sha256(stranger)}`).get()).exists, false);
  const url = new URL(link);
  assert.equal(url.pathname, "/portal");
  assert.equal(url.searchParams.get("mode"), "signIn");

  const token = await idTokenFromLink(email, link);
  await assert.rejects(idTokenFromLink(email, link), /INVALID_OOB_CODE/, "a link works once");

  const view = await memberPortal(token);
  assert.equal(view.email, email);
  assert.deepEqual(view.member, {
    name: "Patricia Portal", globalId, status: "active", category: "Professional", paidThrough: "2027-03-31",
    email, phone: "+256 772 000111", organisation: "Example Audit Ltd", graceUntil: null,
  });
  const mine = view.events.find(e => e.slug === slug);
  assert.ok(mine, "the member's registration is listed");
  assert.equal(view.events.some(e => e.slug === other), false);
  assert.deepEqual({ ...mine, startsAt: undefined, endsAt: undefined }, {
    slug, title: "Portal day " + run, startsAt: undefined, endsAt: undefined, ticketName: "Member", amountUgx: 150000,
    paymentStatus: "unpaid", invoiceNumber: registration.invoiceNumber, hasReceipt: false, checkedIn: false,
  });

  // Documents open through fresh private links that lead to the member's own records.
  const ticketPath = await openMyDocument(token, "ticket", slug);
  assert.match(ticketPath, /^\/tickets\/[\w-]{32}$/);
  assert.equal((await ticketByToken(ticketPath.split("/").pop())).fullName, "Patricia Portal");
  const invoicePath = await openMyDocument(token, "invoice", slug);
  assert.equal((await invoiceByToken(invoicePath.split("/").pop())).number, registration.invoiceNumber);
  await assert.rejects(openMyDocument(token, "receipt", slug), /no receipt yet/);
  await assert.rejects(openMyDocument(token, "ticket", other), /not registered for this event/);
  await assert.rejects(openMyDocument(token, "ticket", "../members"), /Choose an event/);
  await assert.rejects(openMyDocument(token, "certificate", slug), /Choose a document/);

  const finance = await signInWith(app, "finance", { financeOfficer: null }, run);
  const manager = await signInWith(app, "manager", { management: null }, run);
  const payment = await recordPayment(finance.token, {
    invoiceNumber: registration.invoiceNumber, method: "mtn", reference: "MP-" + run, amountUgx: 150000, paidOn: today, notes: "",
  });
  await approvePayment(manager.token, payment.id);
  const paid = (await memberPortal(token)).events.find(e => e.slug === slug);
  assert.equal(paid.paymentStatus, "paid");
  assert.equal(paid.hasReceipt, true);
  const receiptPath = await openMyDocument(token, "receipt", slug);
  assert.ok((await receiptByToken(receiptPath.split("/").pop())).number);

  // A status change shows straight away; a record whose email no longer matches shows nothing.
  const memberRef = db.doc(`memberEmails/${sha256(email)}`);
  const memberId = (await memberRef.get()).get("memberId");
  await db.doc(`members/${memberId}`).update({ status: "expired" });
  assert.equal((await memberPortal(token)).member.status, "expired");
  await db.doc(`members/${memberId}`).update({ email: `moved-${run}@example.test` });
  assert.deepEqual(await memberPortal(token), { email, member: null, events: [], history: { payments: [], attendance: [] }, request: null });
  await assert.rejects(openMyDocument(token, "ticket", slug), /No member record matches/);
});

test("the portal needs a verified email and shows nothing for addresses outside the register", async () => {
  const unverified = await signInWith(app, "unverified", {}, run);
  await assert.rejects(memberPortal(unverified.token), /Sign in with the link sent to your email/);
  await assert.rejects(openMyDocument(unverified.token, "ticket", "x"), /Sign in with the link/);
  await assert.rejects(memberPortal("not-a-token"));

  const email = `verified-${run}@example.test`;
  const password = randomUUID();
  await getAuth(app).createUser({ email, password, emailVerified: true });
  assert.deepEqual(await memberPortal(await idToken(email, password)), { email, member: null, events: [], history: { payments: [], attendance: [] }, request: null });
});
