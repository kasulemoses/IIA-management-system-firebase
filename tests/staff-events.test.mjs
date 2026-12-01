import assert from "node:assert/strict";
import { test } from "node:test";
import { applyCommand, startInstant } from "../src/features/staff-events/model.ts";
import { profileMembers } from "../scripts/profile-members.mjs";

const fields = { title: "Audit forum", description: "Public agenda", venue: "Hall", startLocal: "2030-05-02T09:00" };
const save = { slug: "audit-forum", operation: "save", fields, expectedVersion: 0 };
const act = (role, draft, operation) => applyCommand(role, draft, { ...save, operation, expectedVersion: draft.version });

test("publisher can publish, edit privately, withdraw and republish at the same slug", () => {
  const draft = applyCommand("editor", null, save);
  const live = act("publisher", draft, "publish");
  assert.equal(live.publishedVersion, 2);
  const edited = act("editor", live, "save");
  assert.equal(edited.publishedVersion, 2);
  const withdrawn = act("publisher", edited, "withdraw");
  assert.equal(withdrawn.publishedVersion, null);
  assert.equal(act("publisher", withdrawn, "publish").slug, "audit-forum");
});

test("unassigned users and editors cannot grant themselves publishing rights", () => {
  assert.throws(() => applyCommand(undefined, null, save), /no access/);
  const draft = applyCommand("editor", null, save);
  for (const operation of ["publish", "withdraw"]) {
    assert.throws(() => act("editor", draft, operation), /permission/);
  }
});

test("conflicting revisions, repeated transitions and invalid fields are rejected", () => {
  const draft = applyCommand("publisher", null, save);
  assert.throws(() => applyCommand("publisher", draft, save), /changed/);
  assert.throws(() => act("publisher", draft, "withdraw"), /already private/);
  assert.throws(() => act("publisher", act("publisher", draft, "publish"), "publish"), /already published/);
  assert.throws(() => applyCommand("editor", null, { ...save, slug: "bad/link" }), /lowercase/);
  assert.throws(() => applyCommand("editor", null, { ...save, fields: { ...fields, startLocal: "2030-02-30T08:00" } }), /valid event date/);
  assert.equal(startInstant(fields.startLocal).toISOString(), "2030-05-02T06:00:00.000Z");
});

test("migration review retains leading zeroes and reports data rows without exposing identifiers", () => {
  const report = profileMembers("source_record_id,global_member_id,member_status\n1,001,active\n2,1,inactive\n2,001,unknown\n");
  assert.deepEqual(report.statusCounts, { active: 1, inactive: 1, unmapped: 1 });
  assert.deepEqual(report.exceptions, [
    { issue: "unmapped_member_status", rows: [3] },
    { issue: "repeated_global_member_id", rows: [1, 3] },
    { issue: "repeated_source_record_id", rows: [2, 3] },
  ]);
  assert.throws(() => profileMembers("id,status\n1,active"), /column/);
});
