import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { getFirestore } from "firebase-admin/firestore";
import { adminApp } from "../../src/lib/firebase/admin.ts";
import { staffOverview } from "../../src/features/dashboard/service.ts";
import { registerForEvent } from "../../src/features/registrations/service.ts";
import { approvePayment, recordPayment } from "../../src/features/payments/service.ts";
import { addMemberWithEmail, kampalaLocal, publishEvent } from "../support/events.mjs";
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
const inDays = days => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Kampala" }).format(new Date(Date.now() + days * 86_400_000));

const attendee = n => ({
  ticketId: "t-guest", fullName: `Overview ${n}`, certificateName: "", email: `overview${n}-${run}@example.test`,
  phone: "+256 700 000000", organisation: "Example Ltd", jobTitle: "", memberNumber: "", attendance: "inPerson",
  invoiceOrganisation: false, consent: true, website: "",
});

// Other suites write to the same emulator at the same time, so shared totals are checked as lower bounds
// and this run's own event is checked exactly.
test("the overview gives each role its own figures, and approvals add to today's income", async () => {
  const finance = await signInWith(app, "finance", { financeOfficer: null }, run);
  const manager = await signInWith(app, "manager", { management: null }, run);
  const officer = await signInWith(app, "membership", { membershipOfficer: null }, run);
  const desk = await signInWith(app, "desk", { checkInStaff: null }, run);
  const nobody = await signInWith(app, "nobody", {}, run);

  await assert.rejects(staffOverview(desk.token), /no overview/);
  await assert.rejects(staffOverview(nobody.token), /no overview/);

  const slug = "overview-" + run;
  await publishEvent(app, slug, { title: "Overview test " + run, capacity: 3, startLocal: kampalaLocal(2, 9), endLocal: kampalaLocal(2, 17) });
  const first = await registerForEvent(slug, attendee(1));
  await registerForEvent(slug, attendee(2));
  await addMemberWithEmail(app, { globalId: "OV1-" + run, email: `ov1-${run}@example.test`, paidThrough: inDays(20) });
  await addMemberWithEmail(app, { globalId: "OV2-" + run, email: `ov2-${run}@example.test`, paidThrough: inDays(45) });
  await addMemberWithEmail(app, { globalId: "OV3-" + run, email: `ov3-${run}@example.test`, paidThrough: inDays(20), status: "expired" });

  // Finance: payments, income and events; no member figures or staff activity.
  const before = await staffOverview(finance.token);
  assert.equal(before.members, null);
  assert.equal(before.activity, null);
  const mine = before.events.find(e => e.slug === slug);
  assert.deepEqual({ registered: mine.registered, capacity: mine.capacity, placesLeft: mine.placesLeft }, { registered: 2, capacity: 3, placesLeft: 1 });
  assert.ok(before.events.length <= 8);

  const payment = await recordPayment(finance.token, {
    invoiceNumber: first.invoiceNumber, method: "cash", reference: "OV-" + run, amountUgx: 200000, paidOn: today, notes: "",
  });
  assert.ok((await staffOverview(finance.token)).payments.awaitingApproval >= 1);
  const { receiptNumber } = await approvePayment(manager.token, payment.id);
  assert.equal((await db.doc(`receipts/${receiptNumber}`).get()).get("category"), "events");

  const after = await staffOverview(manager.token);
  assert.ok(after.income.today.totalUgx - before.income.today.totalUgx >= 200000, "the approval counts toward today");
  assert.ok(after.income.year.totalUgx >= after.income.month.totalUgx && after.income.month.totalUgx >= after.income.today.totalUgx);
  assert.ok(after.income.byMethod.some(m => m.method === "cash" && m.amountUgx >= 200000));
  assert.ok(after.income.byCategory.some(c => c.category === "events"));
  const day = await db.doc(`incomeDays/${today}`).get();
  assert.ok(day.get("byMethod.cash") >= 200000 && day.get("byCategory.events") >= 200000);

  // Management: everything, with corrections to approve but not import rows to review.
  assert.ok(after.activity.length > 0 && after.activity.length <= 8);
  assert.ok(after.activity.every((a, i, all) => i === 0 || all[i - 1].at >= a.at), "newest first");
  assert.equal(typeof after.members.toApprove, "number");
  assert.equal(after.members.toReview, null);
  assert.equal(after.members.profileChanges, null);

  // Membership: member figures and its own waiting work only.
  const membership = await staffOverview(officer.token);
  assert.deepEqual([membership.payments, membership.income, membership.events, membership.activity], [null, null, null, null]);
  const m = membership.members;
  assert.equal(m.total, Object.values(m.byStatus).reduce((a, b) => a + b, 0));
  assert.ok(m.byStatus.active >= 2 && m.byStatus.expired >= 1);
  assert.ok(m.expiringSoon >= 2, "both active members within 60 days count; the expired one does not");
  assert.equal(m.expiringUntil, inDays(60));
  assert.equal(typeof m.toReview, "number");
  assert.equal(typeof m.profileChanges, "number");
  assert.equal(m.toApprove, null);
});
