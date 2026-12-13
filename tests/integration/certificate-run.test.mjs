import assert from "node:assert/strict";
import { test } from "node:test";
import { getFirestore, Timestamp } from "firebase-admin/firestore";
import { publishEvent } from "../support/events.mjs";

if (process.env.FIRESTORE_EMULATOR_HOST !== "127.0.0.1:8080" || process.env.FIREBASE_AUTH_EMULATOR_HOST !== "127.0.0.1:9099") {
  throw new Error("Run this suite using the documented Firebase emulators:exec command.");
}
// The run looks at every event, so it gets an emulator project of its own.
process.env.FIREBASE_PROJECT_ID = "demo-iia-certificates";
process.env.SITE_URL = "https://members.example.test";
const { adminApp } = await import("../../src/lib/firebase/admin.ts");
const { runCertificates } = await import("../../src/features/certificates/service.ts");
const app = adminApp();
const db = getFirestore(app);

async function event(slug, endedDaysAgo) {
  await publishEvent(app, slug, { title: slug });
  const ends = new Date(Date.now() - endedDaysAgo * 864e5);
  await db.doc(`publicEvents/${slug}`).update({ startsAt: Timestamp.fromDate(new Date(ends.getTime() - 4 * 36e5)), endsAt: Timestamp.fromDate(ends) });
  await db.doc(`eventRegistrations/${slug}/entries/a`).set({
    attendee: { email: `a-${slug}@example.test`, fullName: "A", certificateName: "", attendance: "inPerson" },
    payment: { status: "paid" }, checkedIn: true, memberId: null,
  });
}

test("the daily run issues certificates for events that ended within the window", async () => {
  for (const d of (await db.collection("certificates").get()).docs) await d.ref.delete();
  await event("recent", 3);
  await event("long-ago", 500);
  await event("future", -10);
  const result = await runCertificates();
  assert.equal(result.issued, 1);
  assert.deepEqual((await db.collection("certificates").get()).docs.map(d => d.get("eventSlug")), ["recent"]);
  assert.equal((await runCertificates()).issued, 0);
  const activity = await db.collection("activityLog").where("action", "==", "certificates.issue").get();
  assert.ok(activity.docs.some(d => d.get("actor.uid") === "system:certificates"));
});
