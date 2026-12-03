import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { permissionsOf } from "../src/features/access/model.ts";
import { readMemberRows } from "../src/features/members/csv.ts";
import { checkMemberFields, mapStatus, memberSearchKeys, sameMember } from "../src/features/members/model.ts";
import { profileMembers } from "../scripts/profile-members.mjs";

const blank = { sourceId: "", globalId: "", name: "", status: "", email: "", phone: "", organisation: "", category: "", paidThrough: "" };

test("source status labels map to the membership lifecycle", () => {
  assert.equal(mapStatus(" Active "), "active");
  assert.equal(mapStatus("PAID_UP"), "active");
  assert.equal(mapStatus("in-good-standing"), "active");
  assert.equal(mapStatus("Inactive"), "expired");
  assert.equal(mapStatus("lapsed"), "expired");
  assert.equal(mapStatus("Suspended"), "suspended");
  assert.equal(mapStatus("resigned"), "cancelled");
  assert.equal(mapStatus("pending verification"), null);
  assert.equal(mapStatus(""), null);
});

test("member fields are cleaned and every problem is listed", () => {
  const { record, issues } = checkMemberFields("global", {
    ...blank, sourceId: " G-1 ", globalId: "123456", name: "  Grace   Akello ", status: "current", email: " Grace@Example.TEST ",
    phone: "+256 772 000111", organisation: "Audit Office", category: "Professional", paidThrough: "2027-05-31",
  }, { requireGlobalId: true });
  assert.deepEqual(issues, []);
  assert.deepEqual(record, {
    source: "global", sourceId: "G-1", globalId: "123456", name: "Grace Akello", status: "active", email: "grace@example.test",
    phone: "+256 772 000111", organisation: "Audit Office", category: "Professional", paidThrough: "2027-05-31",
  });

  const bad = checkMemberFields("erp", { ...blank, status: "pending", email: "not-an-email", phone: "abc", paidThrough: "2027-02-30" }, { requireGlobalId: true });
  assert.deepEqual(bad.issues.sort(), ["invalid_email", "invalid_paid_through", "invalid_phone", "missing_global_member_id", "missing_source_record_id", "unmapped_member_status"]);

  const awaitingGlobal = checkMemberFields("erp", { ...blank, sourceId: "E-9", status: "active" }, { requireGlobalId: false });
  assert.deepEqual(awaitingGlobal.issues, []);
  assert.equal(awaitingGlobal.record.globalId, null);
  assert.equal(awaitingGlobal.record.email, null);
});

test("a stored member compares equal when only blanks differ", () => {
  const { record } = checkMemberFields("global", { ...blank, sourceId: "G-1", globalId: "1", name: "A", status: "active" }, { requireGlobalId: true });
  assert.equal(sameMember({ ...record, phone: undefined, email: undefined, paidThrough: "" }, record), true);
  assert.equal(sameMember({ ...record, status: "expired" }, record), false);
  assert.equal(sameMember({ ...record, email: "a@example.test" }, record), false);
});

test("search keys cover name prefixes, email and Global ID", () => {
  const keys = memberSearchKeys({ name: "Grace Akello", email: "grace@example.test", globalId: "ABC-123" });
  for (const key of ["gr", "grace", "ak", "akello", "e:grace@example.test", "g:abc-123"]) assert.ok(keys.includes(key), key);
});

test("the import file is read with optional columns, and repeats within it are flagged", () => {
  const csv = "﻿SOURCE_RECORD_ID,global_member_id,member_status,full_name,email,paid_through,unused\n" +
    "A1,100,active,Grace Akello,grace@example.test,2027-05-31,x\n" +
    "A2,100,expired,Peter Ssali,peter@example.test,,x\n" +
    "A3,300,active,Joan Nambi,GRACE@example.test,,x\n" +
    "A4,400,Pending,Kato Free,,,x\n";
  const rows = readMemberRows("global", csv);
  assert.equal(rows.length, 4);
  assert.deepEqual(rows[0].issues, ["repeated_global_member_id", "repeated_email"]);
  assert.deepEqual(rows[1].issues, ["repeated_global_member_id"]);
  assert.deepEqual(rows[0].fields.paidThrough, "2027-05-31");
  assert.deepEqual(rows[1].issues.includes("repeated_email"), false);
  assert.deepEqual(rows[2].issues, ["repeated_email"]);
  assert.deepEqual(rows[3].issues, ["unmapped_member_status"]);
  assert.equal(rows[3].fields.phone, "");

  assert.throws(() => readMemberRows("global", "source_record_id,member_status\nA,active\n"), /global_member_id/);
  assert.throws(() => readMemberRows("global", "source_record_id,global_member_id,member_status,email,email\nA,1,active,a,b\n"), /one column each/);
  assert.throws(() => readMemberRows("global", "source_record_id,global_member_id,member_status\n\"A,1,active\n"), /malformed/);
});

test("the local profiler uses the import's rules", () => {
  const report = profileMembers(readFileSync("docs/migration/fictional-members.csv", "utf8"));
  assert.equal(report.total, 3);
  assert.deepEqual(report.statusCounts, { unmapped: 1, active: 1, expired: 1 });
  assert.deepEqual(report.exceptions.find(e => e.issue === "repeated_global_member_id").rows, [1, 2]);
});

test("Management approves member corrections; only Membership imports", () => {
  const record = role => ({ email: null, roles: { [role]: { expiresAt: null, grantedAt: null, grantedBy: null } } });
  const now = new Date();
  assert.equal(permissionsOf(record("management"), now).has("members.approve"), true);
  assert.equal(permissionsOf(record("management"), now).has("members.manage"), false);
  assert.equal(permissionsOf(record("membershipOfficer"), now).has("members.approve"), false);
});
