import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { getFirestore } from "firebase-admin/firestore";
import { adminApp } from "../../src/lib/firebase/admin.ts";
import { registerForEvent, invoiceByToken, listRegistrations } from "../../src/features/registrations/service.ts";
import { approvePayment, listPayments, lookupInvoice, receiptByToken, recordPayment, rejectPayment } from "../../src/features/payments/service.ts";
import { publishEvent } from "../support/events.mjs";
import { signInWith } from "../support/staff.mjs";

const projectId = "demo-iia-uganda";
if (process.env.FIRESTORE_EMULATOR_HOST !== "127.0.0.1:8080" || process.env.FIREBASE_AUTH_EMULATOR_HOST !== "127.0.0.1:9099") {
  throw new Error("Run this suite using the documented Firebase emulators:exec command.");
}
process.env.FIREBASE_PROJECT_ID = projectId;
process.env.SITE_URL = "https://events.example.test";
const run = randomUUID().slice(0, 8);
const app = adminApp();
const db = getFirestore(app);
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Kampala" }).format(new Date());

const attendee = n => ({
  ticketId: "t-guest", fullName: `Payer ${n}`, certificateName: "", email: `payer${n}-${run}@example.test`,
  phone: "+256 700 000000", organisation: "Example Ltd", jobTitle: "", memberNumber: "", attendance: "inPerson",
  invoiceOrganisation: false, consent: true, website: "",
});

test("payments need a second person, flag problems and issue receipts on approval", async () => {
  const slug = "paid-event-" + run;
  await publishEvent(app, slug);
  const first = await registerForEvent(slug, attendee(1));
  const second = await registerForEvent(slug, attendee(2));
  const invoiceToken = first.invoicePath.split("/").pop();

  const admin = await signInWith(app, "admin", { administrator: null }, run);
  const finance = await signInWith(app, "finance", { financeOfficer: null }, run);
  const manager = await signInWith(app, "manager", { management: null }, run);
  const both = await signInWith(app, "both", { financeOfficer: null, management: null }, run);
  const editor = await signInWith(app, "editor", { websiteEditor: null }, run);
  const payment = (overrides = {}) => ({
    invoiceNumber: first.invoiceNumber, method: "mtn", reference: "MP-" + run, amountUgx: 200000, paidOn: today, notes: "", ...overrides,
  });

  // Permissions.
  await assert.rejects(listPayments(editor.token), /cannot work with payments/);
  await assert.rejects(recordPayment(manager.token, payment()), /Finance officer access/);
  assert.equal((await lookupInvoice(finance.token, first.invoiceNumber.toLowerCase())).totalUgx, 200000);
  await assert.rejects(lookupInvoice(finance.token, "INV-1999-000001"), /No invoice/);

  // A short payment is recorded but flagged, and administrators are told.
  const short = await recordPayment(finance.token, payment({ amountUgx: 150000, reference: "SHORT-" + run }));
  assert.deepEqual(short.flags, ["amountDiffers"]);
  const alerts = await db.collection("mail").where("to", "==", admin.email).get();
  assert.ok(alerts.docs.some(doc => doc.get("message.subject") === `Payment needs attention: ${first.invoiceNumber}`));
  await assert.rejects(approvePayment(manager.token, short.id), /flagged/);

  // A second payment while one is pending is flagged too; reusing a reference is refused.
  const extra = await recordPayment(finance.token, payment());
  assert.deepEqual(extra.flags, ["otherPending"]);
  await assert.rejects(recordPayment(finance.token, payment({ reference: ` mp-${run} `.toUpperCase() })), /already been recorded/);
  await assert.rejects(rejectPayment(finance.token, extra.id, "Duplicate"), /Approval permission/);
  await assert.rejects(rejectPayment(manager.token, extra.id, " "), /reason/);
  await rejectPayment(manager.token, extra.id, "Recorded while another entry was pending");
  await rejectPayment(manager.token, short.id, "Payer to top up; refund policy pending");

  // Correct entry: the recorder cannot approve it even with approval rights.
  const good = await recordPayment(both.token, payment());
  assert.deepEqual(good.flags, []);
  await assert.rejects(approvePayment(both.token, good.id), /different person/);
  const { receiptNumber } = await approvePayment(manager.token, good.id);
  assert.match(receiptNumber, /^RCT-\d{4}-\d{6}$/);
  await assert.rejects(approvePayment(manager.token, good.id), /already been decided/);

  // Invoice, registration and receipt all reflect the approval.
  assert.equal((await invoiceByToken(invoiceToken)).status, "paid");
  const registrations = await listRegistrations(finance.token, slug);
  assert.equal(registrations.items.find(r => r.invoiceNumber === first.invoiceNumber).paymentStatus, "paid");
  assert.equal(registrations.items.find(r => r.invoiceNumber === second.invoiceNumber).paymentStatus, "unpaid");
  const receiptMail = (await db.collection("mail").where("message.subject", "==", `Payment received: ${first.invoiceNumber}`).get()).docs[0];
  assert.equal(receiptMail.get("to"), `payer1-${run}@example.test`);
  const receiptToken = receiptMail.get("message.text").match(/receipts\/([A-Za-z0-9_-]{32})/)[1];
  const receipt = await receiptByToken(receiptToken);
  assert.equal(receipt.number, receiptNumber);
  assert.equal(receipt.amountUgx, 200000);
  assert.equal(receipt.reference, "MP-" + run);
  assert.equal(receipt.confirmedBy, manager.email);
  assert.equal(await receiptByToken("y".repeat(32)), null);

  // Money arriving for an already-paid invoice is flagged for follow-up.
  const late = await recordPayment(finance.token, payment({ method: "bank", reference: "BANK-" + run }));
  assert.deepEqual(late.flags, ["invoicePaid"]);

  // Lists and activity.
  const overview = await listPayments(manager.token);
  assert.ok(overview.canApprove && !overview.canRecord);
  assert.ok(overview.pending.some(p => p.id === late.id));
  const decided = overview.decided.filter(p => p.invoiceNumber === first.invoiceNumber).map(p => p.status);
  assert.deepEqual(decided.sort(), ["approved", "rejected", "rejected"]);
  const log = await db.collection("activityLog").where("area", "==", "payments").get();
  const actions = log.docs.filter(doc => [short.id, extra.id, good.id, late.id].includes(doc.get("target"))).map(doc => doc.get("action")).sort();
  assert.deepEqual(actions, ["payment.approve", "payment.record", "payment.record", "payment.record", "payment.record", "payment.reject", "payment.reject"]);

  // Browser clients cannot read payment data.
  const base = `http://127.0.0.1:8080/v1/projects/${projectId}/databases/(default)/documents/`;
  for (const path of [`payments/${good.id}`, `receipts/${receiptNumber}`]) assert.equal((await fetch(base + path)).status, 403);
});
