import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applicationFee, checkDocument, cleanFileName, emptyFields, missingDocuments, readDraft, sniffType, submissionProblems,
} from "../src/features/applications/model.ts";
import { incomeCategory } from "../src/features/dashboard/model.ts";
import { completeFields } from "./support/applications.mjs";


test("drafts save half-finished answers, trimmed and limited, ignoring unknown keys", () => {
  const draft = readDraft({ fullName: "  Sarah   Nakato ", declareEthics: "yes", admin: true, experienceYears: 4 });
  assert.equal(draft.fullName, "Sarah Nakato");
  assert.equal(draft.declareEthics, false, "only true ticks a box");
  assert.equal(draft.experienceYears, "", "non-text answers are dropped");
  assert.equal("admin" in draft, false);
  assert.equal(draft.category, "professional");
  assert.throws(() => readDraft({ fullName: "x".repeat(151) }), /Keep your full legal name to 150 characters/);
  assert.throws(() => readDraft({ category: "honorary" }), /membership category/);
  assert.deepEqual(readDraft(null), emptyFields());
});

test("a complete application can be submitted; each gap is named", () => {
  const today = "2027-03-10";
  assert.deepEqual(submissionProblems(completeFields(), today), []);
  const problems = submissionProblems(emptyFields(), today);
  assert.ok(problems.includes("Enter your full legal name."));
  assert.ok(problems.includes("Tick: I agree to follow the IIA Code of Ethics."));
  const check = (overrides, pattern) => assert.ok(submissionProblems({ ...completeFields(), ...overrides }, today).some(p => pattern.test(p)), pattern);
  check({ dateOfBirth: "2010-01-01" }, /at least 18/);
  check({ dateOfBirth: "1990-02-30" }, /valid date of birth/);
  check({ experienceYears: "0" }, /at least 1 year/);
  check({ experienceYears: "2.5" }, /whole number/);
  check({ graduationYear: "2030" }, /year you completed/);
  check({ phone: "call me" }, /mobile phone number using digits/);
  check({ refereeEmail: "john@" }, /valid email address for your supervisor/);
  check({ hasDisciplinaryRecord: "yes" }, /details of the disciplinary action/);
  check({ previousMemberNumber: "U-123", forgotMemberNumber: true }, /not both/);
  assert.deepEqual(submissionProblems({ ...completeFields(), dateOfBirth: "2009-03-10" }, today), [], "18 today is old enough");
});

test("documents are checked by their content, not their name", () => {
  const pdf = new TextEncoder().encode("%PDF-1.7\n...");
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2]);
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]);
  assert.equal(sniffType(pdf), "application/pdf");
  assert.equal(sniffType(new TextEncoder().encode("<html>")), null);
  assert.equal(checkDocument("academicCertificate", pdf), "application/pdf");
  assert.equal(checkDocument("photo", png), "image/png");
  assert.equal(checkDocument("photo", jpeg), "image/jpeg");
  assert.throws(() => checkDocument("photo", pdf), /Passport-size photo: upload a JPEG or PNG file/);
  assert.throws(() => checkDocument("cv", jpeg), /CV: upload a PDF file/);
  assert.throws(() => checkDocument("cv", new Uint8Array()), /empty/);
  const big = new Uint8Array(2 * 1024 * 1024 + 1); big.set([0xff, 0xd8, 0xff]);
  assert.throws(() => checkDocument("photo", big), /too large/);
  assert.equal(cleanFileName("../../etc/passwd<script>.pdf"), "....etcpasswdscript.pdf");
  assert.equal(cleanFileName("Académie certificate (2019).pdf"), "Académie certificate (2019).pdf");
  assert.equal(cleanFileName(undefined), "document");
  assert.deepEqual(missingDocuments({ photo: {} }), ["academicCertificate", "refereeLetter"]);
});

test("the joining fee comes from configuration, and applications stay closed without it", () => {
  assert.equal(applicationFee({ IIA_APPLICATION_FEE_UGX: "500000" }), 500000);
  assert.equal(applicationFee({ IIA_APPLICATION_FEE_UGX: " 50000 " }), 50000);
  for (const value of [undefined, "", "0", "-5", "50,000", "1e6"]) assert.equal(applicationFee({ IIA_APPLICATION_FEE_UGX: value }), null, String(value));
  assert.equal(incomeCategory({ type: "membershipApplication" }), "applications");
});

test("review rules: who may edit, the checklist, notes, waiting time and membership numbers", async () => {
  const { applicantCanEdit, readChecks, uncheckedItems, readNote, daysWaiting, formatMembershipNumber, reviewChecks } =
    await import("../src/features/applications/model.ts");
  assert.deepEqual(["draft", undefined, "returned", "submitted", "recommended", "approved", "rejected"].map(applicantCanEdit),
    [true, true, true, false, false, false, false]);
  const all = Object.fromEntries(Object.keys(reviewChecks).map(k => [k, true]));
  assert.deepEqual(uncheckedItems(readChecks(all)), []);
  assert.deepEqual(uncheckedItems(readChecks({ ...all, photo: "yes", extra: true })), ["photo"]);
  assert.equal("extra" in readChecks({ extra: true }), false);
  assert.equal(readNote("  Please   upload\n\n\n\na clearer photo ", "a note"), "Please upload\n\na clearer photo");
  assert.equal(readNote(undefined, "a note", true), "");
  assert.throws(() => readNote(" ", "the reason"), /Write the reason/);
  assert.throws(() => readNote("x".repeat(1001), "the reason"), /1000 characters/);
  const submitted = new Date("2027-03-01T09:00:00+03:00");
  assert.equal(daysWaiting(submitted, new Date("2027-03-08T08:59:00+03:00")), 6);
  assert.equal(daysWaiting(submitted, new Date("2027-03-08T09:00:00+03:00")), 7);
  assert.equal(daysWaiting(submitted, new Date("2027-02-28T09:00:00+03:00")), 0);
  assert.equal(formatMembershipNumber(2027, 42), "IIAU-2027-00042");
  assert.throws(() => formatMembershipNumber(2027, 100000), /out of range/);
});
