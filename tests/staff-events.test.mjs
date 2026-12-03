import assert from "node:assert/strict";
import { test } from "node:test";
import { applyCommand, normalizeDraft, startInstant, toPublishedEvent, validateFields } from "../src/features/staff-events/model.ts";
import { profileMembers } from "../scripts/profile-members.mjs";

const fields = {
  title: "Audit forum", description: "Public agenda", format: "hybrid", venue: "Hall", onlineLink: "https://meet.example.test/forum",
  startLocal: "2030-05-02T09:00", endLocal: "2030-05-03T17:00", registrationClosesLocal: "2030-04-30T17:00",
  cpdHours: 7.5, capacity: 1000,
  tickets: [
    { id: "t-member", name: "Member", audience: "member", priceUgx: 1_500_000 },
    { id: "t-guest", name: "Non-member", audience: "nonMember", priceUgx: 1_600_000 },
  ],
  contact: { name: "Events desk", email: "Events@Example.test", phone: "+256 700 000000" }, terms: "",
};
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
  assert.throws(() => applyCommand("editor", null, { ...save, fields: { ...fields, startLocal: "2030-02-30T08:00" } }), /valid start date/);
  assert.equal(startInstant(fields.startLocal).toISOString(), "2030-05-02T06:00:00.000Z");
});

test("migration review retains leading zeroes and reports data rows without exposing identifiers", () => {
  const report = profileMembers("source_record_id,global_member_id,member_status\n1,001,active\n2,1,inactive\n2,001,unknown\n");
  assert.deepEqual(report.statusCounts, { unmapped: 1, active: 1, expired: 1 });
  assert.deepEqual(report.exceptions.sort((a, b) => a.issue.localeCompare(b.issue)), [
    { issue: "repeated_global_member_id", rows: [1, 3] },
    { issue: "repeated_source_record_id", rows: [2, 3] },
    { issue: "unmapped_member_status", rows: [3] },
  ]);
  assert.throws(() => profileMembers("id,status\n1,active"), /column/);
});

test("event details are validated as a whole", () => {
  const valid = validateFields(fields);
  assert.equal(valid.contact.email, "events@example.test");
  const invalid = [
    [{ endLocal: "2030-05-02T08:00" }, /end after it starts/],
    [{ registrationClosesLocal: "2030-05-04T09:00" }, /close before the event ends/],
    [{ format: "inPerson" }, /Remove the online link/],
    [{ onlineLink: "http://meet.example.test" }, /https/],
    [{ format: "inPerson", onlineLink: "", venue: " " }, /venue name and address/],
    [{ tickets: [] }, /at least one ticket/],
    [{ tickets: [fields.tickets[0], { ...fields.tickets[1], id: "t-member" }] }, /invalid identifier/],
    [{ tickets: [{ ...fields.tickets[0], priceUgx: 10.5 }] }, /whole-shilling price for ticket 1/],
    [{ tickets: [{ ...fields.tickets[0], audience: "staff" }] }, /who can buy/],
    [{ capacity: 0 }, /capacity/],
    [{ cpdHours: 1.25 }, /half hours/],
    [{ contact: { email: "not-an-email" } }, /contact email/],
  ];
  for (const [change, message] of invalid) assert.throws(() => validateFields({ ...fields, ...change }), message);
  const online = validateFields({ ...fields, format: "online", venue: "" });
  assert.equal(online.venue, "");
  assert.equal(validateFields({ ...fields, registrationClosesLocal: "" }).registrationClosesLocal, fields.startLocal);
  assert.equal(validateFields({ ...fields, capacity: null, cpdHours: 0 }).capacity, null);
});

test("the published copy omits the private joining link and converts Kampala times", () => {
  const draft = applyCommand("editor", null, save);
  const published = toPublishedEvent(draft);
  assert.equal("onlineLink" in published, false);
  assert.equal(published.endsAt.toISOString(), "2030-05-03T14:00:00.000Z");
  assert.equal(published.registrationClosesAt.toISOString(), "2030-04-30T14:00:00.000Z");
  assert.deepEqual(published.tickets.map(t => t.priceUgx), [1_500_000, 1_600_000]);
});

test("drafts saved before event details existed open, but cannot be published until completed", () => {
  const legacy = normalizeDraft({ slug: "old-event", version: 1, publishedVersion: null,
    title: "Old", description: "Text", venue: "Hall", startLocal: "2030-05-02T09:00" });
  assert.equal(legacy.format, "inPerson");
  assert.deepEqual(legacy.tickets, []);
  assert.throws(() => applyCommand("publisher", legacy, { ...save, slug: "old-event", operation: "publish", expectedVersion: 1 }), /end date/);
});
