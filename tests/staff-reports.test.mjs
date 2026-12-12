import assert from "node:assert/strict";
import { test } from "node:test";
import { permissionsOf } from "../src/features/access/model.ts";
import { allowedReports, expiringMembers, memberSummary, paymentSummary, readPeriod } from "../src/features/staff-reports/model.ts";

const staff = roles => permissionsOf({ email: null, roles: Object.fromEntries(roles.map(r => [r, { expiresAt: null, grantedAt: null, grantedBy: null }])) }, new Date());
const member = (name, overrides = {}) => ({
  source: "global", sourceId: name, globalId: "G-" + name, name, status: "active", email: null, phone: "", organisation: "",
  category: "Professional", paidThrough: null, ...overrides,
});

test("reports follow who may see membership and money (§11.3)", () => {
  assert.deepEqual(allowedReports(staff(["membershipOfficer"])), ["members", "expiring"]);
  assert.deepEqual(allowedReports(staff(["financeOfficer"])), ["payments", "events"]);
  assert.deepEqual(allowedReports(staff(["management"])), ["members", "expiring", "payments", "events"]);
  assert.deepEqual(allowedReports(staff(["eventsOfficer"])), ["events"]);
  assert.deepEqual(allowedReports(staff(["checkInStaff", "websiteEditor", "administrator"])), []);
});

test("report periods are real Kampala dates, in order, at most 366 days", () => {
  const p = readPeriod("2027-03-01", "2027-03-31");
  assert.equal(p.start.toISOString(), "2027-02-28T21:00:00.000Z");
  assert.equal(p.end.toISOString(), "2027-03-31T21:00:00.000Z", "the end date is included");
  assert.throws(() => readPeriod("2027-02-30", "2027-03-01"), /start and end dates/);
  assert.throws(() => readPeriod("2027-03-02", "2027-03-01"), /on or after/);
  assert.throws(() => readPeriod(undefined, "2027-03-01"), /start and end dates/);
  assert.doesNotThrow(() => readPeriod("2028-01-01", "2028-12-31"), "a leap year is 366 days");
  assert.throws(() => readPeriod("2027-01-01", "2028-01-02"), /up to 366 days/);
});

test("the member list counts statuses, categories and organisations", () => {
  const s = memberSummary([
    member("A", { organisation: "Audit Office", category: "Professional" }),
    member("B", { organisation: " audit  office ", status: "expired" }),
    member("C", { organisation: "Example Ltd", category: "student" }),
    member("D", { category: "Student" }),
    member("E", { category: " " }),
  ]);
  assert.equal(s.total, 5);
  assert.deepEqual(s.byStatus.map(r => [r.key, r.count]), [["active", 4], ["expired", 1], ["suspended", 0], ["cancelled", 0]]);
  assert.deepEqual(s.byCategory.map(r => [r.label, r.count]), [["Professional", 2], ["student", 2], ["Not recorded", 1]]);
  assert.deepEqual(s.organisations.top.map(r => [r.label, r.count]), [["Audit Office", 2], ["Example Ltd", 1]]);
  assert.equal(s.organisations.notGiven, 2);
});

test("expiring memberships separate overdue, expiring and undated active members", () => {
  const r = expiringMembers([
    member("Late", { paidThrough: "2027-05-31" }),
    member("Soon", { paidThrough: "2027-07-10" }),
    member("Today", { paidThrough: "2027-06-15" }),
    member("Later", { paidThrough: "2027-12-31" }),
    member("Lapsed", { paidThrough: "2027-05-31", status: "expired" }),
    member("Unknown"),
  ], "2027-06-15", 30);
  assert.equal(r.until, "2027-07-15");
  assert.deepEqual(r.overdue.map(m => m.name), ["Late"]);
  assert.deepEqual(r.expiring.map(m => m.name), ["Today", "Soon"]);
  assert.equal(r.noDate, 1);
});

test("payments are totalled by category, method and month", () => {
  const p = (issuedOn, amountUgx, method = "mtn", category = "events") => ({ receiptNumber: issuedOn + amountUgx, issuedAt: new Date(issuedOn), issuedOn,
    receivedFrom: "X", invoiceNumber: "I", method, reference: "R", amountUgx, category });
  const s = paymentSummary([p("2027-03-30", 200000, "bank"), p("2027-04-02", 150000), p("2027-04-03", 50000, "mtn", "other")]);
  assert.equal(s.totalUgx, 400000);
  assert.deepEqual(s.byCategory.map(r => [r.label, r.amountUgx]), [["Event registrations", 350000], ["Other", 50000]]);
  assert.deepEqual(s.byMethod.map(r => [r.key, r.count, r.amountUgx]), [["bank", 1, 200000], ["mtn", 2, 200000]]);
  assert.deepEqual(s.byMonth.map(r => [r.label, r.amountUgx]), [["March 2027", 200000], ["April 2027", 200000]]);
});
