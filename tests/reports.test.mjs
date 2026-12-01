import assert from "node:assert/strict";
import { test } from "node:test";
import { permissionsOf } from "../src/features/access/model.ts";
import { buildEventReport, csvCell, sheetDateTime, toCsv } from "../src/features/reports/model.ts";

const entry = overrides => ({
  fullName: "Test Person", certificateName: "", email: "t@example.test", phone: "+256 700 000000", organisation: "",
  jobTitle: "", memberNumber: null, memberVerified: false, ticketName: "Non-member", priceUgx: 200000, attendance: "inPerson",
  paymentStatus: "unpaid", invoiceNumber: null, receiptNumber: null, registeredAt: null, checkedInAt: null, checkInDesk: null,
  admittedUnpaid: false, ...overrides,
});
const at = new Date("2027-05-10T07:00:00Z");
const entries = [
  entry({ ticketName: "Member", priceUgx: 150000, memberVerified: true, paymentStatus: "paid", organisation: "Example Ltd", checkedInAt: at }),
  entry({ paymentStatus: "paid", organisation: " example   LTD ", checkedInAt: at }),
  entry({ organisation: "Audit Office", checkedInAt: at, admittedUnpaid: true }),
  entry({ organisation: "Audit Office" }),
  entry({ ticketName: "Student", priceUgx: 0, paymentStatus: "notRequired", attendance: "online" }),
];
const receipts = [{ method: "mtn", amountUgx: 150000 }, { method: "bank", amountUgx: 200000 }];

test("the event report counts registration, payment, attendance, tickets, members and organisations", () => {
  const report = buildEventReport(entries, receipts, { endsAt: new Date("2027-05-10T14:00:00Z") }, at, false);
  assert.equal(report.ended, false);
  assert.deepEqual(report.totals, {
    registered: 5, paid: 2, unpaid: 2, free: 1, inPerson: 4, online: 1, checkedIn: 3, notCheckedIn: 1, admittedUnpaid: 1,
  });
  assert.deepEqual(report.tickets, [
    { name: "Non-member", registered: 3, checkedIn: 2 },
    { name: "Member", registered: 1, checkedIn: 1 },
    { name: "Student", registered: 1, checkedIn: 0 },
  ]);
  assert.deepEqual(report.members, { verified: 1, others: 4 });
  assert.deepEqual(report.organisations, {
    distinct: 2, notGiven: 1, top: [{ label: "Audit Office", count: 2 }, { label: "Example Ltd", count: 2 }],
  });
  assert.equal(report.finance, undefined, "income is left out for staff without finance access");
  assert.equal(buildEventReport(entries, [], { endsAt: new Date("2027-05-10T06:00:00Z") }, at, false).ended, true);
});

test("income totals come from invoices and approved receipts", () => {
  const { finance } = buildEventReport(entries, receipts, { endsAt: at }, at, true);
  assert.deepEqual(finance, {
    invoicedUgx: 750000, receivedUgx: 350000, outstandingUgx: 400000,
    byMethod: [{ method: "bank", count: 1, amountUgx: 200000 }, { method: "mtn", count: 1, amountUgx: 150000 }],
  });
});

test("an event with nobody registered reports zeros", () => {
  const report = buildEventReport([], [], { endsAt: at }, at, true);
  assert.equal(report.totals.registered, 0);
  assert.deepEqual(report.tickets, []);
  assert.deepEqual(report.finance, { invoicedUgx: 0, receivedUgx: 0, outstandingUgx: 0, byMethod: [] });
});

test("CSV cells are quoted, and spreadsheet formulas are neutralised", () => {
  assert.equal(csvCell("Plain"), "Plain");
  assert.equal(csvCell('Says "hi", twice'), '"Says ""hi"", twice"');
  assert.equal(csvCell("=HYPERLINK(\"http://x\")"), "\"'=HYPERLINK(\"\"http://x\"\")\"");
  assert.equal(csvCell("@SUM(A1)"), "'@SUM(A1)");
  assert.equal(csvCell("-2+3"), "'-2+3");
  assert.equal(csvCell(-5), "-5");
  assert.equal(csvCell(null), "");
  assert.equal(csvCell(true), "Yes");
  assert.equal(toCsv([["a", "Nakato Ámos"], [1, null]]), "﻿a,Nakato Ámos\r\n1,\r\n");
});

test("spreadsheet times are Kampala wall-clock time", () => {
  assert.equal(sheetDateTime(new Date("2027-05-10T06:05:00Z")), "2027-05-10 09:05");
  assert.equal(sheetDateTime(new Date("2027-05-10T21:30:00Z")), "2027-05-11 00:30");
  assert.equal(sheetDateTime(null), null);
});

test("financial figures are for Finance and Management only", () => {
  const record = role => ({ email: null, roles: { [role]: { expiresAt: null, grantedAt: null, grantedBy: null } } });
  const now = new Date();
  assert.equal(permissionsOf(record("financeOfficer"), now).has("finance.read"), true);
  assert.equal(permissionsOf(record("management"), now).has("finance.read"), true);
  assert.equal(permissionsOf(record("eventsOfficer"), now).has("finance.read"), false);
});
