import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";
import { getFirestore } from "firebase-admin/firestore";
import { staffAdmin } from "../../src/lib/firebase/staff-admin.ts";
import { grantAccess, listActivity, listStaff, myAccess, revokeAccess } from "../../src/features/access/service.ts";
import { listDrafts } from "../../src/features/staff-events/service.ts";
import { signInWith } from "../support/staff.mjs";

const projectId = "demo-iia-uganda";
if (process.env.FIRESTORE_EMULATOR_HOST !== "127.0.0.1:8080" ||
    process.env.FIREBASE_AUTH_EMULATOR_HOST !== "127.0.0.1:9099") {
  throw new Error("Run this suite using the documented Firebase emulators:exec command.");
}
process.env.FIREBASE_PROJECT_ID = projectId;
const runId = randomUUID();
const app = staffAdmin();
const inDays = n => new Date(Date.now() + n * 86_400_000);
const kampalaDate = date => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Kampala" }).format(date);

test("administrators grant, delegate and revoke access with an activity record", async () => {
  const admin = await signInWith(app, "admin", { administrator: null }, runId);
  const delegate = await signInWith(app, "delegate", { administrator: inDays(5) }, runId);
  const officer = await signInWith(app, "officer", { eventsOfficer: null }, runId);
  const expired = await signInWith(app, "expired", { eventsOfficer: inDays(-1) }, runId);
  const outsider = await signInWith(app, "outsider", {}, runId);

  // Expired and missing grants confer nothing.
  await assert.rejects(listDrafts(expired.token), /no access/);
  assert.deepEqual((await myAccess(outsider.token)).permissions, []);
  assert.deepEqual((await myAccess(delegate.token)).roles.map(r => r.role), ["administrator"]);

  // Only administrators manage staff or read activity.
  await assert.rejects(listStaff(officer.token), /Administrator access/);
  await assert.rejects(grantAccess(officer.token, { email: outsider.email, role: "eventsOfficer", until: null }), /Administrator access/);
  await assert.rejects(listActivity(officer.token), /cannot view/);

  // A brand-new staff member gets an account and a one-time setup link.
  const newcomer = `newcomer-${runId}@example.test`;
  const created = await grantAccess(admin.token, { email: newcomer.toUpperCase(), role: "financeOfficer", until: kampalaDate(inDays(30)) });
  assert.equal(created.created, true);
  assert.equal(created.email, newcomer);
  assert.match(created.setupLink, /^https?:\/\//);
  const listed = (await listStaff(admin.token)).find(s => s.uid === created.uid);
  assert.equal(listed.roles[0].role, "financeOfficer");
  assert.ok(listed.roles[0].expiresAt);
  assert.equal(listed.roles[0].grantedBy, admin.email);

  // A delegated administrator is bounded by their own access period.
  await assert.rejects(grantAccess(delegate.token, { email: outsider.email, role: "eventsOfficer", until: null }), /until their own access ends/);
  await assert.rejects(grantAccess(delegate.token, { email: outsider.email, role: "administrator", until: kampalaDate(inDays(2)) }), /permanent administrator/);
  await assert.rejects(revokeAccess(delegate.token, admin.uid, "administrator"), /permanent administrator/);
  await assert.rejects(revokeAccess(admin.token, admin.uid, "administrator"), /your own/);

  // Granting an existing account takes effect immediately; revoking ends its sessions.
  const granted = await grantAccess(delegate.token, { email: outsider.email, role: "eventsOfficer", until: kampalaDate(inDays(2)) });
  assert.equal(granted.created, false);
  assert.equal(granted.setupLink, null);
  assert.equal((await listDrafts(outsider.token)).role, "publisher");
  await delay(1100); // token revocation has one-second resolution
  await revokeAccess(admin.token, outsider.uid, "eventsOfficer");
  await assert.rejects(listDrafts(outsider.token), /expired/);
  await assert.rejects(revokeAccess(admin.token, outsider.uid, "eventsOfficer"), /already been removed/);

  // Each change is in the central activity log, newest first.
  const { items } = await listActivity(admin.token);
  const mine = items.filter(item => item.target === outsider.uid || item.target === created.uid);
  assert.deepEqual(mine.map(item => item.action), ["staff.revoke", "staff.grant", "staff.grant"]);
  assert.equal(mine[0].actor, admin.email);
  assert.equal(mine[1].actor, delegate.email);
  assert.match(mine[2].summary, /Finance officer access until/);

  // Neither collection is readable from a browser client.
  const base = `http://127.0.0.1:8080/v1/projects/${projectId}/databases/(default)/documents/`;
  const logId = (await getFirestore(app).collection("activityLog").limit(1).get()).docs[0].id;
  for (const path of ["staffAccess/" + admin.uid, "activityLog/" + logId]) {
    assert.equal((await fetch(base + path)).status, 403);
  }
});
