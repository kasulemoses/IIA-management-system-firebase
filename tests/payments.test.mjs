import assert from "node:assert/strict";
import { test } from "node:test";
import {
  flagsFor, formatReceiptNumber, normaliseReference, requireIndependentDecision, validateInvoiceNumber,
  validatePayment, validateReason,
} from "../src/features/payments/model.ts";

const today = "2027-03-10";
const input = { invoiceNumber: " inv-2027-000042 ", method: "mtn", reference: " MP2703.1234 ", amountUgx: 200000, paidOn: "2027-03-09", notes: "" };

test("payment entries are validated and normalised", () => {
  const payment = validatePayment(input, today);
  assert.equal(payment.invoiceNumber, "INV-2027-000042");
  assert.equal(payment.reference, "MP2703.1234");
  const cases = [
    [{ invoiceNumber: "42" }, /INV-2027-000042/],
    [{ method: "cheque" }, /how the payment was made/],
    [{ reference: "" }, /transaction reference/],
    [{ reference: "<script>" }, /transaction reference/],
    [{ amountUgx: 0 }, /whole shillings/],
    [{ amountUgx: 10.5 }, /whole shillings/],
    [{ paidOn: "2027-02-30" }, /date the payment/],
    [{ paidOn: "2027-03-11" }, /future/],
    [{ notes: "x".repeat(501) }, /500 characters/],
  ];
  for (const [change, message] of cases) assert.throws(() => validatePayment({ ...input, ...change }, today), message);
  assert.throws(() => validateInvoiceNumber("RCT-2027-000001"), /invoice number/);
});

test("references match regardless of case and spacing", () => {
  assert.equal(normaliseReference("ab 12 cd"), normaliseReference("AB12CD"));
});

test("problem payments are flagged rather than silently accepted", () => {
  const unpaid = { status: "unpaid", totalUgx: 200000 };
  assert.deepEqual(flagsFor(unpaid, 200000, false), []);
  assert.deepEqual(flagsFor(unpaid, 150000, false), ["amountDiffers"]);
  assert.deepEqual(flagsFor(unpaid, 200000, true), ["otherPending"]);
  assert.deepEqual(flagsFor({ ...unpaid, status: "paid" }, 200000, false), ["invoicePaid"]);
  assert.deepEqual(flagsFor({ ...unpaid, status: "cancelled" }, 1, false), ["invoiceCancelled", "amountDiffers"]);
});

test("the recorder cannot decide their own payment, and decisions are final", () => {
  const pending = { status: "pending", recordedBy: { uid: "maker" } };
  assert.doesNotThrow(() => requireIndependentDecision(pending, "checker"));
  assert.throws(() => requireIndependentDecision(pending, "maker"), /different person/);
  assert.throws(() => requireIndependentDecision({ ...pending, status: "approved" }, "checker"), /already been decided/);
  assert.throws(() => validateReason("  "), /reason/);
});

test("receipt numbers are sequential per year", () => {
  assert.equal(formatReceiptNumber(2027, 7), "RCT-2027-000007");
  assert.throws(() => formatReceiptNumber(2027, 1_000_000));
});
