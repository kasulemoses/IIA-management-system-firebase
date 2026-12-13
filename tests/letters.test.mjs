import assert from "node:assert/strict";
import { test } from "node:test";
import {
  displayCode, formatLetterNumber, letterEligibility, letterStatus, normaliseCode, readAddressee, signatory, verificationCode,
} from "../src/features/letters/model.ts";

test("only active members paid up today can get a letter", () => {
  const today = "2026-12-13";
  assert.deepEqual(letterEligibility({ status: "active", paidThrough: "2027-05-31" }, today), { eligible: true, validUntil: "2027-05-31" });
  assert.equal(letterEligibility({ status: "active", paidThrough: "2026-12-13" }, today).eligible, true, "paid through today counts");
  assert.match(letterEligibility({ status: "active", paidThrough: "2026-11-30" }, today).reason, /once your subscription is renewed/, "grace is not good standing");
  assert.match(letterEligibility({ status: "expired", paidThrough: "2027-05-31" }, today).reason, /renewed/);
  assert.match(letterEligibility({ status: "active", paidThrough: null }, today).reason, /no record of your subscription payment/);
  assert.match(letterEligibility({ status: "suspended", paidThrough: "2027-05-31" }, today).reason, /suspended\. Contact the Membership office/);
  assert.match(letterEligibility({ status: "cancelled", paidThrough: "2027-05-31" }, today).reason, /cancelled/);
});

test("letter numbers and verification codes", () => {
  assert.equal(formatLetterNumber(2026, 7), "GS-2026-00007");
  assert.throws(() => formatLetterNumber(2026, 0), /out of range/);
  const code = verificationCode(new Uint8Array([0, 1, 2, 3, 4, 5, 30, 31, 255, 100, 9]));
  assert.equal(code, "ABCDEF9AHH");
  assert.match(verificationCode(crypto.getRandomValues(new Uint8Array(16))), /^[A-HJKMNP-Z2-9]{10}$/);
  assert.throws(() => verificationCode(new Uint8Array(4)), /Not enough/);
  assert.equal(displayCode("ABCDEF9AJ6"), "ABCDE-F9AJ6");
  assert.equal(normaliseCode(" abcde-f9aj6 "), "ABCDEF9AJ6", "typed as printed, in any case");
  assert.equal(normaliseCode("ABCDE F9AJ6"), "ABCDEF9AJ6");
  assert.equal(normaliseCode("ABCDEF9AJ0"), null, "0 is never used");
  assert.equal(normaliseCode("ABCDE"), null);
  assert.equal(normaliseCode(undefined), null);
});

test("what a verifier is told", () => {
  const letter = { validUntil: "2027-05-31", withdrawn: false };
  assert.equal(letterStatus(letter, "active", "2027-05-31"), "valid");
  assert.equal(letterStatus(letter, "active", "2027-06-01"), "expired");
  assert.equal(letterStatus(letter, "expired", "2027-01-01"), "valid", "the letter stands for its period");
  assert.equal(letterStatus({ ...letter, withdrawn: true }, "active", "2027-01-01"), "withdrawn");
  assert.equal(letterStatus(letter, "suspended", "2027-01-01"), "withdrawn", "suspension withdraws it");
  assert.equal(letterStatus(letter, "cancelled", "2028-01-01"), "withdrawn");
});

test("addressee and signatory", () => {
  assert.equal(readAddressee("  Human   Resources,\nExample Bank "), "Human Resources, Example Bank");
  assert.equal(readAddressee(undefined), "");
  assert.throws(() => readAddressee("x".repeat(121)), /120 characters/);
  assert.deepEqual(signatory({}), { name: "Membership Office", title: "Institute of Internal Auditors Uganda" });
  assert.deepEqual(signatory({ IIA_LETTER_SIGNATORY_NAME: " Jane Doe ", IIA_LETTER_SIGNATORY_TITLE: "Executive Director" }),
    { name: "Jane Doe", title: "Executive Director" });
});
