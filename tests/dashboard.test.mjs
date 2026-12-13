import assert from "node:assert/strict";
import { test } from "node:test";
import { permissionsOf } from "../src/features/access/model.ts";
import { addDays, incomeCategory, incomePeriods, placesLeft, summariseIncome, visibleSections } from "../src/features/dashboard/model.ts";

const staff = roles => permissionsOf({ email: null, roles: Object.fromEntries(roles.map(r => [r, { expiresAt: null, grantedAt: null, grantedBy: null }])) }, new Date());

test("each role sees only the overview sections it is allowed (§11.3)", () => {
  const sections = roles => [...visibleSections(staff(roles))].sort();
  assert.deepEqual(sections(["financeOfficer"]), ["events", "income", "payments"]);
  assert.deepEqual(sections(["membershipOfficer"]), ["members"]);
  assert.deepEqual(sections(["management"]), ["activity", "events", "income", "members", "payments"]);
  assert.deepEqual(sections(["eventsOfficer"]), ["events"]);
  assert.deepEqual(sections(["administrator"]), ["activity"]);
  assert.deepEqual(sections(["checkInStaff"]), [], "scan-only staff go straight to check-in");
  assert.deepEqual(sections(["websiteEditor"]), []);
});

test("income adds up today, this month and this calendar year in Kampala dates", () => {
  const day = (date, totalUgx, method = "mtn", category = "events") =>
    ({ date, totalUgx, count: 1, byCategory: { [category]: totalUgx }, byMethod: { [method]: totalUgx } });
  const summary = summariseIncome([
    day("2026-12-31", 999), // last year
    day("2027-01-15", 100_000, "bank"),
    day("2027-03-01", 200_000, "mtn", "other"),
    day("2027-03-09", 50_000, "airtel"),
    day("2027-03-10", 450_000, "mtn"),
    day("2027-03-11", 7), // tomorrow, a clock-skew guard
  ], "2027-03-10");
  assert.deepEqual(summary.today, { totalUgx: 450_000, count: 1 });
  assert.deepEqual(summary.month, { totalUgx: 700_000, count: 3 });
  assert.deepEqual(summary.year, { totalUgx: 800_000, count: 4 });
  assert.deepEqual(summary.byCategory, [{ category: "events", amountUgx: 600_000 }, { category: "other", amountUgx: 200_000 }]);
  assert.deepEqual(summary.byMethod.map(m => m.method), ["mtn", "bank", "airtel"]);
  assert.deepEqual(summariseIncome([], "2027-03-10"), {
    today: { totalUgx: 0, count: 0 }, month: { totalUgx: 0, count: 0 }, year: { totalUgx: 0, count: 0 }, byCategory: [], byMethod: [],
  });
});

test("periods, categories and places left", () => {
  assert.deepEqual(incomePeriods("2027-03-10"), { today: "2027-03-10", monthStart: "2027-03-01", yearStart: "2027-01-01" });
  assert.equal(addDays("2027-04-01", 60), "2027-05-31");
  assert.equal(addDays("2027-12-31", 1), "2028-01-01");
  assert.equal(incomeCategory({ type: "eventRegistration" }), "events");
  assert.equal(incomeCategory(undefined), "other");
  assert.equal(placesLeft({ registered: 12, capacity: 100 }), 88);
  assert.equal(placesLeft({ registered: 105, capacity: 100 }), 0);
  assert.equal(placesLeft({ registered: 5, capacity: null }), null);
});
