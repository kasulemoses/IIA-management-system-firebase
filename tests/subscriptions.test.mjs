import assert from "node:assert/strict";
import { test } from "node:test";
import {
  membershipYear, paidThroughAfter, renewalOffer, subscriptionFees, subscriptionYear, yearStarting,
} from "../src/features/subscriptions/model.ts";
import { incomeCategory } from "../src/features/dashboard/model.ts";

const fees = { subscription: 450000, reactivation: 200000 };

test("the membership year runs from 1 June to 31 May", () => {
  assert.deepEqual(membershipYear("2026-06-01"), { start: 2026, label: "2026/27", from: "2026-06-01", to: "2027-05-31" });
  assert.equal(membershipYear("2026-05-31").label, "2025/26");
  assert.equal(membershipYear("2027-01-15").label, "2026/27");
  assert.equal(yearStarting(2099).label, "2099/00");
  assert.equal(subscriptionYear({ yearStart: 2026 }).to, "2027-05-31");
  assert.throws(() => subscriptionYear({}), /without a membership year/);
});

test("members pay for the current year, the next one from 1 April, and nothing earlier", () => {
  const offer = (paidThrough, today, status = "active") => renewalOffer({ status, paidThrough }, today, fees);
  // Not paid for the current year (new, imported without a date, or expired): pay this year.
  assert.deepEqual(offer(null, "2026-09-10"), {
    kind: "due", year: yearStarting(2026), reactivation: false, totalUgx: 450000,
    lines: [{ description: "Annual subscription 2026/27 (1 June 2026 to 31 May 2027)", amountUgx: 450000 }],
  });
  assert.equal(offer("2026-05-31", "2026-06-01", "expired").year.label, "2026/27");
  // Paid for this year: the next year opens on 1 April.
  assert.deepEqual(offer("2027-05-31", "2027-03-31"), { kind: "paid", through: "2027-05-31", opensOn: "2027-04-01" });
  assert.equal(offer("2027-05-31", "2027-04-01").year.label, "2027/28");
  // Paid for next year as well: nothing more until the following April.
  assert.deepEqual(offer("2028-05-31", "2027-04-20"), { kind: "paid", through: "2028-05-31", opensOn: "2028-04-01" });
  // Missed years are not billed.
  assert.equal(offer("2024-05-31", "2026-03-01").year.label, "2025/26");
});

test("a membership lapsed more than two years pays the reactivation fee too", () => {
  const lapsed = renewalOffer({ status: "expired", paidThrough: "2024-05-31" }, "2026-06-01", fees);
  assert.equal(lapsed.reactivation, true);
  assert.equal(lapsed.totalUgx, 650000);
  assert.match(lapsed.lines[1].description, /Reactivation fee/);
  assert.equal(renewalOffer({ status: "expired", paidThrough: "2024-05-31" }, "2026-05-31", fees).reactivation, false, "exactly two years is not more than two");
  assert.equal(renewalOffer({ status: "active", paidThrough: null }, "2030-01-01", fees).reactivation, false, "no date, no lapse to measure");
});

test("suspended and cancelled members are sent to the Membership office", () => {
  assert.equal(renewalOffer({ status: "suspended", paidThrough: null }, "2026-07-01", fees).kind, "contact");
  assert.match(renewalOffer({ status: "cancelled", paidThrough: null }, "2026-07-01", fees).reason, /reinstated/);
});

test("fees, paid-through dates and income category", () => {
  assert.deepEqual(subscriptionFees({}), { subscription: 450000, reactivation: 200000 });
  assert.deepEqual(subscriptionFees({ IIA_SUBSCRIPTION_FEE_UGX: "500000", IIA_REACTIVATION_FEE_UGX: "abc" }), { subscription: 500000, reactivation: 200000 });
  assert.equal(paidThroughAfter(null, yearStarting(2026)), "2027-05-31");
  assert.equal(paidThroughAfter("2025-05-31", yearStarting(2026)), "2027-05-31");
  assert.equal(paidThroughAfter("2029-05-31", yearStarting(2026)), "2029-05-31", "never moves a date backwards");
  assert.equal(incomeCategory({ type: "subscription" }), "subscriptions");
});
