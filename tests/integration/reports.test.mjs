import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { getFirestore, Timestamp } from "firebase-admin/firestore";
import { adminApp } from "../../src/lib/firebase/admin.ts";
import { registerForEvent } from "../../src/features/registrations/service.ts";
import { approvePayment, recordPayment } from "../../src/features/payments/service.ts";
import { checkIn } from "../../src/features/check-in/service.ts";
import { attendeeListCsv, eventReport } from "../../src/features/reports/service.ts";
import { addMember, publishEvent } from "../support/events.mjs";
import { signInWith } from "../support/staff.mjs";

if (process.env.FIRESTORE_EMULATOR_HOST !== "127.0.0.1:8080" || process.env.FIREBASE_AUTH_EMULATOR_HOST !== "127.0.0.1:9099") {
  throw new Error("Run this suite using the documented Firebase emulators:exec command.");
}
process.env.FIREBASE_PROJECT_ID = "demo-iia-uganda";
const run = randomUUID().slice(0, 8);
const app = adminApp();
const db = getFirestore(app);
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Kampala" }).format(new Date());

const person = (n, ticketId, fullName, extra = {}) => ({
  ticketId, fullName, certificateName: "", email: `report${n}-${run}@example.test`, phone: `+256 70${n} 000 00${n}`,
  organisation: "Example Ltd", jobTitle: "", memberNumber: "", attendance: "inPerson", invoiceOrganisation: false, consent: true,
  website: "", ...extra,
});

test("event reports total registration, attendance and income, and export an attendee list for Excel", async () => {
  const slug = "report-" + run;
  const empty = "report-empty-" + run;
  await publishEvent(app, slug, { title: "Report day " + run });
  await publishEvent(app, empty, { title: "Quiet event " + run });
  await addMember(app, "G-" + run, "active");
  const member = await registerForEvent(slug, person(1, "t-member", "Moses Member", { memberNumber: "G-" + run }));
  await registerForEvent(slug, person(2, "t-guest", "=cmd|' /C calc'!A0", { organisation: "audit office" }));
  const student = await registerForEvent(slug, person(3, "t-free", "Sarah Student", { organisation: "", attendance: "online" }));
  await db.doc(`publicEvents/${slug}`).update({
    startsAt: Timestamp.fromMillis(Date.now() - 3_600_000), endsAt: Timestamp.fromMillis(Date.now() + 3_600_000),
  });

  const finance = await signInWith(app, "finance", { financeOfficer: null }, run);
  const manager = await signInWith(app, "manager", { management: null }, run);
  const officer = await signInWith(app, "officer", { eventsOfficer: null }, run);
  const editor = await signInWith(app, "editor", { websiteEditor: null }, run);

  const recorded = await recordPayment(finance.token, {
    invoiceNumber: member.invoiceNumber, method: "airtel", reference: "AT-R-" + run, amountUgx: 150000, paidOn: today, notes: "",
  });
  await approvePayment(manager.token, recorded.id);
  await checkIn(officer.token, { slug, ticket: member.ticketPath.split("/").pop(), desk: "Desk 1" });

  // Finance sees income; the events officer sees attendance only; editors see nothing.
  const forFinance = await eventReport(finance.token, slug);
  assert.deepEqual(forFinance.report.totals, {
    registered: 3, paid: 1, unpaid: 1, free: 1, inPerson: 2, online: 1, checkedIn: 1, notCheckedIn: 1, admittedUnpaid: 0,
  });
  assert.deepEqual(forFinance.report.members, { verified: 1, others: 2 });
  assert.deepEqual(forFinance.report.organisations, { distinct: 2, notGiven: 1, top: [{ label: "audit office", count: 1 }, { label: "Example Ltd", count: 1 }] });
  assert.deepEqual(forFinance.report.finance, {
    invoicedUgx: 350000, receivedUgx: 150000, outstandingUgx: 200000, byMethod: [{ method: "airtel", count: 1, amountUgx: 150000 }],
  });
  const forOfficer = await eventReport(officer.token, slug);
  assert.equal(forOfficer.report.finance, undefined);
  assert.equal(forOfficer.report.totals.checkedIn, 1);
  await assert.rejects(eventReport(editor.token, slug), /cannot view event reports/);
  await assert.rejects(attendeeListCsv(editor.token, slug), /cannot view event reports/);
  await assert.rejects(eventReport(finance.token, "no-such-event-" + run), /unavailable/);
  assert.equal((await eventReport(finance.token, empty)).report.totals.registered, 0);

  // The attendee list opens in Excel, with formulas neutralised and every person listed.
  const { filename, csv } = await attendeeListCsv(officer.token, slug);
  assert.equal(filename, `${slug}-attendees.csv`);
  assert.ok(csv.startsWith("﻿Full name,Name on certificate,Email,"));
  const lines = csv.trim().split("\r\n");
  assert.equal(lines.length, 4);
  assert.ok(lines.some(line => line.startsWith(`Moses Member,Moses Member,report1-${run}@example.test,'+256 701 000 001,Example Ltd,,G-${run},Yes,Member,150000,In person,Paid,${member.invoiceNumber},RCT-`)));
  assert.ok(lines.some(line => line.startsWith("'=cmd|' /C calc'!A0,")), "a formula-like name is prefixed");
  assert.ok(lines.some(line => line.startsWith("Sarah Student") && line.includes(",Online,No payment needed,,,")));
  assert.match(lines.find(l => l.startsWith("Moses")), /,\d{4}-\d{2}-\d{2} \d{2}:\d{2},Desk 1$/);
  assert.ok(student.ticketPath);

  const exports = await db.collection("activityLog").where("action", "==", "report.export").where("target", "==", slug).get();
  assert.equal(exports.size, 1);
  assert.equal(exports.docs[0].get("actor.email"), officer.email);
  assert.match(exports.docs[0].get("summary"), /3 people/);
});
