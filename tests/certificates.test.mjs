import assert from "node:assert/strict";
import { test } from "node:test";
import { certificateEligibility, cpdByYear, formatCertificateNumber, formatHours } from "../src/features/certificates/model.ts";

test("only paid or free participants who attended get a certificate, after the event", () => {
  const ended = { endsAt: new Date("2027-05-01T14:00:00Z") };
  const after = new Date("2027-05-01T15:00:00Z");
  const desk = { checkedIn: true, online: false, paymentStatus: "paid" };
  assert.equal(certificateEligibility(desk, ended, after), "eligible");
  assert.equal(certificateEligibility({ ...desk, paymentStatus: "notRequired" }, ended, after), "eligible", "free tickets count as fully paid");
  assert.equal(certificateEligibility({ ...desk, paymentStatus: "unpaid" }, ended, after), "unpaid");
  assert.equal(certificateEligibility({ ...desk, checkedIn: false }, ended, after), "notAttended", "no-shows get nothing");
  assert.equal(certificateEligibility({ ...desk, checkedIn: false, online: true }, ended, after), "eligible", "online participants cannot check in at a desk");
  assert.equal(certificateEligibility(desk, ended, new Date("2027-05-01T13:59:00Z")), "notEnded");
});

test("certificate numbers, hours and CPD by year", () => {
  assert.equal(formatCertificateNumber(2027, 42), "CERT-2027-000042");
  assert.throws(() => formatCertificateNumber(2027, 1_000_000), /out of range/);
  assert.deepEqual([formatHours(1), formatHours(6), formatHours(2.5)], ["1 hour", "6 hours", "2.5 hours"]);
  const years = cpdByYear([
    { date: "2026-11-02", title: "Workshop", hours: 2.5, source: "certificate" },
    { date: "2027-04-20", title: "Conference", hours: 16, source: "certificate" },
    { date: "2026-03-10", title: "Old seminar", hours: 4, source: "imported" },
    { date: "2027-01-15", title: "Webinar", hours: 1.1, source: "certificate" },
  ]);
  assert.deepEqual(years.map(y => [y.year, y.hours, y.entries.map(e => e.title)]), [
    [2027, 17.1, ["Conference", "Webinar"]],
    [2026, 6.5, ["Workshop", "Old seminar"]],
  ]);
  assert.deepEqual(cpdByYear([]), []);
});
