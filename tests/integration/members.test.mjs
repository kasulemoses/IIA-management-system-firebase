import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { test } from "node:test";
import { getFirestore } from "firebase-admin/firestore";
import { adminApp } from "../../src/lib/firebase/admin.ts";
import { confirmMembers, previewMembers } from "../../src/features/members/import-service.ts";
import { searchRegister } from "../../src/features/members/register-service.ts";
import {
  approveCorrection, dismissException, listExceptions, proposeCorrection, rejectCorrection,
} from "../../src/features/members/review-service.ts";
import { registerForEvent } from "../../src/features/registrations/service.ts";
import { addMember, publishEvent } from "../support/events.mjs";
import { signInWith } from "../support/staff.mjs";

if (process.env.FIRESTORE_EMULATOR_HOST !== "127.0.0.1:8080" || process.env.FIREBASE_AUTH_EMULATOR_HOST !== "127.0.0.1:9099") {
  throw new Error("Run this suite using the documented Firebase emulators:exec command.");
}
process.env.FIREBASE_PROJECT_ID = "demo-iia-uganda";
const run = randomUUID().slice(0, 8);
const app = adminApp();
const db = getFirestore(app);
const sha256 = value => createHash("sha256").update(value).digest("hex");
const id = n => `${n}-${run}`;
const email = n => `${n}-${run}@example.test`;

async function importAll(token, source, csv) {
  const preview = await previewMembers(token, source, csv);
  const ready = preview.rows.filter(r => r.decision === "ready").map(r => r.row);
  for (;;) {
    const step = await confirmMembers(token, source, csv, preview.id, ready);
    if (step.completed) return { preview, totals: step.totals };
  }
}

const fields = overrides => ({
  sourceId: "", globalId: "", name: "", status: "", email: "", phone: "", organisation: "", category: "", paidThrough: "", ...overrides,
});

test("imports add clean members, set problem rows aside, and corrections need a second person", async () => {
  const officer = await signInWith(app, "membership", { membershipOfficer: null }, run);
  const manager = await signInWith(app, "manager", { management: null }, run);
  const both = await signInWith(app, "both", { membershipOfficer: null, management: null }, run);
  const finance = await signInWith(app, "finance", { financeOfficer: null }, run);
  await addMember(app, id("G-TAKEN"), "active");

  await assert.rejects(previewMembers(finance.token, "global", "x"), /Membership officer access/);
  await assert.rejects(listExceptions(finance.token), /cannot review member records/);
  await assert.rejects(searchRegister(finance.token), /cannot view the member register/);

  const csv = [
    "source_record_id,global_member_id,member_status,full_name,email,phone,organisation,category,paid_through",
    `${id("S1")},${id("G1")},Active,Grace Akello,${email("grace")},+256 772 000001,Audit Office,Professional,2027-05-31`,
    `${id("S2")},${id("G2")},lapsed,Peter Ssali,,,,Professional,`,
    `${id("S3")},${id("G3")},pending verification,Joan Nambi,${email("joan")},,,,`,
    `${id("S4")},${id("G-TAKEN")},active,Kato Clash,,,,,`,
    `${id("S5")},,active,Awaiting Global,${email("await")},,,,`,
  ].join("\n");

  // Preview changes nothing and shows each row's decision.
  const { preview, totals } = await importAll(officer.token, "global", csv);
  assert.deepEqual(preview.rows.map(r => r.decision), ["ready", "ready", "held", "held", "held"]);
  assert.deepEqual(preview.rows[3].issues, ["global_conflict"]);
  assert.deepEqual(totals, { imported: 2, existing: 0, held: 3 });
  assert.equal((await previewMembers(officer.token, "global", csv)).completed, true);

  // Imported members are searchable by name, email and Global ID, and verify member prices.
  assert.deepEqual((await searchRegister(manager.token, "grace ak")).items.map(m => m.sourceId), [id("S1")]);
  const grace = (await searchRegister(officer.token, email("grace").toUpperCase())).items[0];
  assert.equal(grace.status, "active");
  assert.equal(grace.paidThrough, "2027-05-31");
  assert.equal((await searchRegister(officer.token, id("G2"))).items[0].status, "expired");
  await assert.rejects(searchRegister(officer.token, "a"), /two letters/);
  const slug = "member-price-" + run;
  await publishEvent(app, slug);
  const attendee = n => ({ ticketId: "t-member", fullName: n, certificateName: "", email: `${n}-${run}@example.test`, phone: "+256 700 000000",
    organisation: "", jobTitle: "", attendance: "inPerson", invoiceOrganisation: false, consent: true, website: "" });
  assert.equal((await registerForEvent(slug, { ...attendee("g"), memberNumber: id("G1") })).ticketName, "Member");
  await assert.rejects(registerForEvent(slug, { ...attendee("p"), memberNumber: id("G2") }), /could not confirm active/);

  // A second file: the unchanged row is skipped, a changed one is set aside, never overwritten.
  const second = [
    "source_record_id,global_member_id,member_status,full_name,email,phone,organisation,category,paid_through",
    `${id("S1")},${id("G1")},Active,Grace Akello,${email("grace")},+256 772 000001,Audit Office,Professional,2027-05-31`,
    `${id("S2")},${id("G2")},active,Peter Ssali,${email("peter")},,,Professional,2027-05-31`,
  ].join("\n");
  assert.deepEqual((await importAll(officer.token, "global", second)).totals, { imported: 0, existing: 1, held: 1 });

  const review = await listExceptions(officer.token);
  assert.equal(review.canCorrect, true);
  assert.equal(review.canApprove, false);
  const row = (sourceId) => review.open.find(r => r.fields.sourceId === sourceId);
  const unmapped = row(id("S3"));
  const clash = row(id("S4"));
  const awaiting = row(id("S5"));
  const renewal = row(id("S2"));
  assert.deepEqual(unmapped.issues, ["unmapped_member_status"]);
  assert.deepEqual(awaiting.issues, ["missing_global_member_id"]);
  assert.deepEqual(renewal.issues, ["source_conflict"]);

  // Corrections are checked before anyone is asked to approve them.
  await assert.rejects(proposeCorrection(officer.token, unmapped.id, { ...unmapped.fields, status: "active", email: "nope" }), /Email is not valid/);
  await assert.rejects(proposeCorrection(officer.token, clash.id, { ...clash.fields }), /Global ID is linked to another record/);
  await assert.rejects(proposeCorrection(manager.token, unmapped.id, { ...unmapped.fields, status: "active" }), /Membership officer access/);
  await proposeCorrection(officer.token, unmapped.id, { ...unmapped.fields, status: "active" });
  await assert.rejects(proposeCorrection(officer.token, unmapped.id, { ...unmapped.fields, status: "active" }), /no longer waiting/);

  // A second person approves; the proposer cannot, even holding approval rights.
  await proposeCorrection(both.token, awaiting.id, fields({ ...awaiting.fields, status: "active" }));
  await assert.rejects(approveCorrection(both.token, awaiting.id), /different person/);
  await assert.rejects(approveCorrection(officer.token, unmapped.id), /Approval permission/);
  await approveCorrection(manager.token, awaiting.id);
  const joined = await approveCorrection(both.token, unmapped.id);
  assert.equal((await db.doc(`members/${joined.memberId}`).get()).get("status"), "active");
  assert.equal((await db.doc(`memberEmails/${sha256(email("joan"))}`).get()).get("memberId"), joined.memberId);
  const noGlobal = (await searchRegister(manager.token, email("await"))).items[0];
  assert.equal(noGlobal.globalId, null);

  // Approving a changed record updates it and moves its identity links.
  await proposeCorrection(officer.token, renewal.id, { ...renewal.fields, email: email("peter2") });
  const updated = await approveCorrection(manager.token, renewal.id);
  const peter = await db.doc(`members/${updated.memberId}`).get();
  assert.deepEqual([peter.get("status"), peter.get("email"), peter.get("paidThrough")], ["active", email("peter2"), "2027-05-31"]);
  assert.equal((await db.doc(`memberEmails/${sha256(email("peter2"))}`).get()).get("memberId"), updated.memberId);

  // Sent back with a reason, then left out with a reason.
  await proposeCorrection(officer.token, clash.id, { ...clash.fields, globalId: id("G4") });
  await assert.rejects(rejectCorrection(manager.token, clash.id, " "), /reason/);
  await rejectCorrection(manager.token, clash.id, "Confirm the Global ID with IIA Global first");
  const sentBack = (await listExceptions(officer.token)).open.find(r => r.id === clash.id);
  assert.equal(sentBack.lastRejection.reason, "Confirm the Global ID with IIA Global first");
  await assert.rejects(dismissException(manager.token, clash.id, "x"), /Membership officer access/);
  await dismissException(officer.token, clash.id, "Duplicate of an existing member");

  const after = await listExceptions(manager.token);
  for (const done of [unmapped, awaiting, renewal, clash]) {
    assert.equal(after.open.some(r => r.id === done.id) || after.pending.some(r => r.id === done.id), false);
  }
  assert.equal(after.settled.find(r => r.id === clash.id).state, "dismissed");

  const log = await db.collection("activityLog").where("area", "==", "members").get();
  const actions = log.docs.filter(d => [unmapped.id, awaiting.id, renewal.id, clash.id].includes(d.get("target"))).map(d => d.get("action")).sort();
  assert.deepEqual(actions, [
    "members.correction.approve", "members.correction.approve", "members.correction.approve",
    "members.correction.propose", "members.correction.propose", "members.correction.propose", "members.correction.propose",
    "members.correction.reject", "members.exception.dismiss",
  ]);
});
