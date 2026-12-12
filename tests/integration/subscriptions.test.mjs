import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { getFirestore } from "firebase-admin/firestore";
import { adminApp } from "../../src/lib/firebase/admin.ts";
import { requestSignInLink } from "../../src/features/portal/service.ts";
import { myRenewal, startRenewal } from "../../src/features/subscriptions/service.ts";
import { membershipYear } from "../../src/features/subscriptions/model.ts";
import { approvePayment, recordPayment } from "../../src/features/payments/service.ts";
import { addMemberWithEmail } from "../support/events.mjs";
import { idTokenFromLink, portalLinkFor, signInWith } from "../support/staff.mjs";

if (process.env.FIRESTORE_EMULATOR_HOST !== "127.0.0.1:8080" || process.env.FIREBASE_AUTH_EMULATOR_HOST !== "127.0.0.1:9099") {
  throw new Error("Run this suite using the documented Firebase emulators:exec command.");
}
process.env.FIREBASE_PROJECT_ID = "demo-iia-uganda";
process.env.SITE_URL = "https://members.example.test";
const run = randomUUID().slice(0, 8);
const app = adminApp();
const db = getFirestore(app);
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Kampala" }).format(new Date());
const thisYear = membershipYear(today);

async function memberToken(label, details) {
  const email = `${label}-${run}@example.test`;
  const memberId = await addMemberWithEmail(app, { globalId: `${label.toUpperCase()}-${run}`, email, name: `${label} ${run}`, ...details });
  await requestSignInLink(email);
  return { email, memberId, token: await idTokenFromLink(email, (await portalLinkFor(app, email)).link) };
}

test("a member renews from the portal and approval extends their membership to 31 May", async () => {
  const finance = await signInWith(app, "finance", { financeOfficer: null }, run);
  const manager = await signInWith(app, "manager", { management: null }, run);
  const member = await memberToken("ruth", { status: "expired", paidThrough: `${thisYear.start}-05-31` });

  const before = await myRenewal(member.token);
  assert.equal(before.offer.kind, "due");
  assert.equal(before.offer.year.label, thisYear.label);
  assert.equal(before.offer.totalUgx, 450000);
  assert.equal(before.invoice, null);

  const first = await startRenewal(member.token);
  assert.equal(first.created, true);
  assert.match(first.invoicePath, /^\/invoices\/[\w-]{32}$/);
  const again = await startRenewal(member.token);
  assert.deepEqual([again.invoiceNumber, again.created], [first.invoiceNumber, false], "asking twice reopens the same invoice");
  assert.notEqual(again.invoicePath, first.invoicePath, "each request gets a fresh private link");
  const invoice = await db.doc(`invoices/${first.invoiceNumber}`).get();
  assert.deepEqual([invoice.get("totalUgx"), invoice.get("source.type"), invoice.get("source.yearStart"), invoice.get("billTo.email")],
    [450000, "subscription", thisYear.start, member.email]);
  assert.deepEqual((await myRenewal(member.token)).invoice, { number: first.invoiceNumber, status: "unpaid", totalUgx: 450000 });
  const mail = await db.collection("mail").where("to", "==", member.email).get();
  assert.equal(mail.docs.filter(d => d.get("category") === "subscription.invoice").length, 1, "one invoice email, not one per click");

  const payment = await recordPayment(finance.token, {
    invoiceNumber: first.invoiceNumber, method: "airtel", reference: "SUB-" + run, amountUgx: 450000, paidOn: today, notes: "",
  });
  const { receiptNumber } = await approvePayment(manager.token, payment.id);
  const renewed = await db.doc(`members/${member.memberId}`).get();
  assert.deepEqual([renewed.get("status"), renewed.get("paidThrough")], ["active", thisYear.to]);
  const receipt = await db.doc(`receipts/${receiptNumber}`).get();
  assert.deepEqual([receipt.get("category"), receipt.get("memberNumber")], ["subscriptions", `RUTH-${run}`]);
  assert.equal((await db.doc(`subscriptions/${member.memberId}-${thisYear.start}`).get()).get("status"), "paid");

  // Paid up: the next year is offered only once renewal opens on 1 April.
  const after = await myRenewal(member.token);
  if (after.offer.kind === "due") assert.equal(after.offer.year.start, thisYear.start + 1);
  else assert.deepEqual([after.offer.kind, after.offer.through], ["paid", thisYear.to]);
});

test("lapsed, suspended and unknown people", async () => {
  const lapsed = await memberToken("sam", { status: "expired", paidThrough: `${thisYear.start - 3}-05-31` });
  const offer = (await myRenewal(lapsed.token)).offer;
  assert.deepEqual([offer.kind, offer.reactivation, offer.totalUgx], ["due", true, 650000]);
  const { invoiceNumber } = await startRenewal(lapsed.token);
  assert.equal((await db.doc(`invoices/${invoiceNumber}`).get()).get("lines").length, 2);

  const suspended = await memberToken("tom", { status: "suspended", paidThrough: null });
  assert.equal((await myRenewal(suspended.token)).offer.kind, "contact");
  await assert.rejects(startRenewal(suspended.token), /suspended/);

  const stranger = await signInWith(app, "stranger", {}, run);
  await assert.rejects(myRenewal(stranger.token), /Sign in with the link|No member record/);
});
