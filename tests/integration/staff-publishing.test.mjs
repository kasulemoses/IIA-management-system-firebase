import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { getFirestore } from "firebase-admin/firestore";
import { staffAdmin } from "../../src/lib/firebase/staff-admin.ts";
import { changeDraft, listDrafts, openDraft } from "../../src/features/staff-events/service.ts";
import { signInWith } from "../support/staff.mjs";
import { findPublicEvent, listUpcomingEvents } from "../../src/features/events/public-events.ts";

const projectId = "demo-iia-uganda";
if (process.env.FIRESTORE_EMULATOR_HOST !== "127.0.0.1:8080" ||
    process.env.FIREBASE_AUTH_EMULATOR_HOST !== "127.0.0.1:9099") {
  throw new Error("Run this suite using the documented Firebase emulators:exec command.");
}
process.env.FIREBASE_PROJECT_ID = projectId;
const runId = randomUUID();

const roleFor = { editor: { websiteEditor: null }, publisher: { eventsOfficer: null }, unassigned: {} };
const signIn = async label => (await signInWith(staffAdmin(), label, roleFor[label], runId)).token;

test("staff sign-in, permission checks, publication and withdrawal against Auth and Firestore", async () => {
  const [editor, publisher, outsider] = await Promise.all(["editor", "publisher", "unassigned"].map(signIn));
  const slug = "workshop-" + runId;
  const fields = {
    title: "Workshop", description: "Public programme", format: "hybrid", venue: "Hall",
    onlineLink: "https://meet.example.test/private-" + runId,
    startLocal: "2090-04-10T09:00", endLocal: "2090-04-10T17:00", registrationClosesLocal: "",
    cpdHours: 6, capacity: 300, terms: "", contact: { name: "", email: "", phone: "" },
    tickets: [{ id: "t-member", name: "Member", audience: "member", priceUgx: 150000 },
      { id: "t-guest", name: "Non-member", audience: "nonMember", priceUgx: 200000 }],
  };
  const save = { slug, expectedVersion: 0, operation: "save", fields };
  await assert.rejects(listDrafts(outsider), /no access/);
  await assert.rejects(changeDraft(outsider, save), /no access/);
  await assert.rejects(changeDraft("", save), /Sign in/);
  const draft = await changeDraft(editor, save);
  assert.equal(draft.version, 1);
  assert.equal(await findPublicEvent(slug), null);
  await assert.rejects(changeDraft(editor, { slug, operation: "publish", expectedVersion: 1 }), /permission/);
  await changeDraft(publisher, { slug, operation: "publish", expectedVersion: 1 });
  const live = await findPublicEvent(slug);
  assert.equal(live.title, "Workshop");
  assert.deepEqual(live.tickets.map(t => t.priceUgx), [150000, 200000]);
  const stored = (await getFirestore(staffAdmin()).doc("publicEvents/" + slug).get()).data();
  assert.equal(JSON.stringify(stored).includes("meet.example.test"), false, "the private link must not be published");
  assert.ok((await listUpcomingEvents()).some(event => event.slug === slug));
  const saveAgain = { ...save, expectedVersion: 2, fields: { ...fields, title: "Revised workshop" } };
  const changes = await Promise.allSettled([changeDraft(editor, saveAgain), changeDraft(editor, saveAgain)]);
  assert.deepEqual(changes.map(result => result.status).sort(), ["fulfilled", "rejected"]);
  assert.equal((await findPublicEvent(slug)).title, "Workshop");
  assert.equal((await openDraft(editor, slug)).draft.title, "Revised workshop");
  await changeDraft(publisher, { slug, operation: "withdraw", expectedVersion: 3 });
  assert.equal(await findPublicEvent(slug), null);
  assert.equal((await listUpcomingEvents()).some(event => event.slug === slug), false);
  const { history } = await openDraft(publisher, slug);
  assert.deepEqual(history.map(entry => entry.operation), ["withdraw", "save", "publish", "save"]);
  assert.match(history[0].actor, /^publisher-/);
  const log = await getFirestore(staffAdmin()).collection("activityLog").where("target", "==", slug).get();
  assert.deepEqual(log.docs.map(doc => doc.get("action")).sort(),
    ["event.publish", "event.save", "event.save", "event.withdraw"]);
  const base = `http://127.0.0.1:8080/v1/projects/${projectId}/databases/(default)/documents/`;
  for (const path of ["eventDrafts/" + slug, "eventDrafts/" + slug + "/history/1"]) {
    assert.equal((await fetch(base + path)).status, 403);
  }
});
