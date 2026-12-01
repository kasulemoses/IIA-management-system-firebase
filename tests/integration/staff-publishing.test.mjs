import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import { staffAdmin } from "../../src/lib/firebase/staff-admin.ts";
import { changeDraft, listDrafts, openDraft } from "../../src/features/staff-events/service.ts";
import { findPublicEvent, listUpcomingEvents } from "../../src/features/events/public-events.ts";

const projectId = "demo-iia-uganda";
if (process.env.FIRESTORE_EMULATOR_HOST !== "127.0.0.1:8080" ||
    process.env.FIREBASE_AUTH_EMULATOR_HOST !== "127.0.0.1:9099") {
  throw new Error("Run this suite using the documented Firebase emulators:exec command.");
}
process.env.FIREBASE_PROJECT_ID = projectId;
const runId = randomUUID();

async function signIn(role) {
  const email = `${role}-${runId}@example.test`;
  const password = randomUUID();
  const user = await getAuth(staffAdmin()).createUser({ email, password });
  if (role !== "unassigned") {
    await getFirestore(staffAdmin()).doc("staffAccess/" + user.uid).set({ eventRole: role });
  }
  const response = await fetch("http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-key", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password, returnSecureToken: true }),
  });
  assert.equal(response.status, 200);
  return (await response.json()).idToken;
}

test("staff sign-in, permission checks, publication and withdrawal against Auth and Firestore", async () => {
  const [editor, publisher, outsider] = await Promise.all(["editor", "publisher", "unassigned"].map(signIn));
  const slug = "workshop-" + runId;
  const fields = { title: "Workshop", description: "Public programme", venue: "Hall", startLocal: "2090-04-10T09:00" };
  const save = { slug, expectedVersion: 0, operation: "save", fields };
  await assert.rejects(listDrafts(outsider), /no access/);
  await assert.rejects(changeDraft(outsider, save), /no access/);
  await assert.rejects(changeDraft("", save), /Sign in/);
  const draft = await changeDraft(editor, save);
  assert.equal(draft.version, 1);
  assert.equal(await findPublicEvent(slug), null);
  await assert.rejects(changeDraft(editor, { slug, operation: "publish", expectedVersion: 1 }), /permission/);
  await changeDraft(publisher, { slug, operation: "publish", expectedVersion: 1 });
  assert.equal((await findPublicEvent(slug)).title, "Workshop");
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
  const base = `http://127.0.0.1:8080/v1/projects/${projectId}/databases/(default)/documents/`;
  for (const path of ["eventDrafts/" + slug, "eventDrafts/" + slug + "/history/1"]) {
    assert.equal((await fetch(base + path)).status, 403);
  }
});
