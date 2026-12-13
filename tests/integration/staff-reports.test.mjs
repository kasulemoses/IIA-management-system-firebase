import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { getFirestore } from "firebase-admin/firestore";
import { adminApp } from "../../src/lib/firebase/admin.ts";
import { staffReport, staffReportCsv } from "../../src/features/staff-reports/service.ts";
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
const kampala = days => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Kampala" }).format(new Date(Date.now() + days * 86_400_000));
const today = kampala(0);

const attendee = n => ({
  ticketId: "t-guest", fullName: `Report ${n}`, certificateName: "", email: `report${n}-${run}@example.test`,
  phone: "+256 700 000000", organisation: "Example Ltd", jobTitle: "", memberNumber: "", attendance: "inPerson",
  invoiceOrganisation: false, consent: true, website: "",
});

// Other suites share the emulator, so this checks its own records exactly and shared totals only loosely.
test("staff open and download the reports their roles allow, and downloads are logged", async () => {
  const finance = await signInWith(app, "finance", { financeOfficer: null }, run);
  const manager = await signInWith(app, "manager", { management: null }, run);
  const officer = await signInWith(app, "membership", { membershipOfficer: null }, run);
  const events = await signInWith(app, "events", { eventsOfficer: null }, run);

  await assert.rejects(staffReport(finance.token, "members"), /cannot open this report/);
  await assert.rejects(staffReport(officer.token, "payments", { from: today, to: today }), /cannot open this report/);
  await assert.rejects(staffReport(manager.token, "invoices"), /Choose a report/);
  await assert.rejects(staffReport(manager.token, "payments", { from: today, to: kampala(-1) }), /on or after/);
  await assert.rejects(staffReport(officer.token, "members", { status: "lapsed" }), /membership status/);
  await assert.rejects(staffReport(officer.token, "expiring", { days: 45 }), /how far ahead/);

  // Members, including a name a spreadsheet would run as a formula.
  await addMemberWithEmail(app, { globalId: "RP1-" + run, email: `rp1-${run}@example.test`, name: `=HYPERLINK("x") ${run}`, paidThrough: kampala(10) });
  await addMemberWithEmail(app, { globalId: "RP2-" + run, email: `rp2-${run}@example.test`, name: `Ruth ${run}`, paidThrough: kampala(-5) });
  await addMemberWithEmail(app, { globalId: "RP3-" + run, email: `rp3-${run}@example.test`, name: `Paul ${run}`, status: "suspended" });

  const all = await staffReport(officer.token, "members");
  assert.equal((await staffReport(officer.token, "members", null)).status, "all", "missing options mean the defaults");
  assert.equal((await staffReport(officer.token, "members", "suspended")).status, "all");
  const mine = all.members.filter(m => m.globalId?.endsWith(run));
  assert.equal(mine.length, 3);
  assert.equal(all.summary.total, all.members.length);
  const suspended = await staffReport(officer.token, "members", { status: "suspended" });
  assert.ok(suspended.members.every(m => m.status === "suspended"));
  assert.ok(suspended.members.some(m => m.globalId === "RP3-" + run));

  const expiring = await staffReport(manager.token, "expiring", { days: 30 });
  assert.ok(expiring.expiring.some(m => m.globalId === "RP1-" + run));
  assert.ok(expiring.overdue.some(m => m.globalId === "RP2-" + run));
  assert.ok(![...expiring.expiring, ...expiring.overdue].some(m => m.globalId === "RP3-" + run), "only active members");

  const list = await staffReportCsv(officer.token, "members");
  assert.ok(list.csv.startsWith("﻿IIA Global ID,Name,Status,Category,Email,Phone,Organisation,Paid through\r\n"));
  assert.ok(list.csv.includes(`RP1-${run},"'=HYPERLINK(""x"") ${run}",Active,`), "formulas are neutralised");
  assert.match(list.filename, /^iia-members-all-\d{4}-\d{2}-\d{2}\.csv$/);
  const logged = await db.collection("activityLog").where("actor.uid", "==", officer.uid).get();
  assert.ok(logged.docs.some(d => d.get("action") === "report.export" && /^Downloaded the member list: all members \(\d+ members?\)$/.test(d.get("summary"))));

  // An event with one approved and one unpaid registration.
  const slug = "report-" + run;
  await publishEvent(app, slug, { title: "Report forum " + run, capacity: 40, startLocal: kampalaLocal(41, 9), endLocal: kampalaLocal(41, 17) });
  const first = await registerForEvent(slug, attendee(1));
  await registerForEvent(slug, attendee(2));
  const payment = await recordPayment(finance.token, {
    invoiceNumber: first.invoiceNumber, method: "airtel", reference: "RP-" + run, amountUgx: 200000, paidOn: today, notes: "",
  });
  const { receiptNumber } = await approvePayment(manager.token, payment.id);

  const payments = await staffReport(finance.token, "payments", { from: today, to: today });
  const receipt = payments.payments.find(p => p.receiptNumber === receiptNumber);
  assert.deepEqual({ ...receipt, issuedAt: undefined }, {
    receiptNumber, issuedAt: undefined, issuedOn: today, receivedFrom: "Report 1", invoiceNumber: first.invoiceNumber,
    method: "airtel", reference: "RP-" + run, amountUgx: 200000, category: "events",
  });
  assert.equal(payments.summary.totalUgx, payments.payments.reduce((s, p) => s + p.amountUgx, 0));
  const paymentsCsv = await staffReportCsv(finance.token, "payments", { from: today, to: today });
  assert.ok(paymentsCsv.csv.includes(`${receiptNumber},`) && paymentsCsv.csv.includes(`,Airtel Money,RP-${run},200000\r\n`));

  const day = kampala(41);
  const expected = { registered: 2, capacity: 40, checkedIn: 0, paid: 1, unpaid: 1 };
  const forFinance = (await staffReport(finance.token, "events", { from: day, to: day })).events.find(e => e.slug === slug);
  assert.deepEqual({ ...expected, receivedUgx: 200000 }, pick(forFinance, [...Object.keys(expected), "receivedUgx"]));
  const forEvents = await staffReport(events.token, "events", { from: day, to: day });
  assert.equal(forEvents.withIncome, false);
  assert.deepEqual({ ...expected, receivedUgx: null }, pick(forEvents.events.find(e => e.slug === slug), [...Object.keys(expected), "receivedUgx"]));
  const eventsCsv = await staffReportCsv(events.token, "events", { from: day, to: day });
  assert.ok(eventsCsv.csv.split("\r\n")[0].endsWith("Paid,Awaiting payment"), "no income column without finance access");
});

const pick = (object, keys) => Object.fromEntries(keys.map(k => [k, object[k]]));
