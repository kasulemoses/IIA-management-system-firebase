import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { getFirestore, Timestamp } from "firebase-admin/firestore";
import { adminApp } from "../../src/lib/firebase/admin.ts";
import { registerForEvent } from "../../src/features/registrations/service.ts";
import { checkIn, checkInCounts, checkInEvents, findAttendees, ticketByToken, undoCheckIn } from "../../src/features/check-in/service.ts";
import { publishEvent } from "../support/events.mjs";
import { signInWith } from "../support/staff.mjs";

if (process.env.FIRESTORE_EMULATOR_HOST !== "127.0.0.1:8080" || process.env.FIREBASE_AUTH_EMULATOR_HOST !== "127.0.0.1:9099") {
  throw new Error("Run this suite using the documented Firebase emulators:exec command.");
}
process.env.FIREBASE_PROJECT_ID = "demo-iia-uganda";
process.env.SITE_URL = "https://events.example.test";
const run = randomUUID().slice(0, 8);
const app = adminApp();
const db = getFirestore(app);

const person = (n, ticketId, fullName) => ({
  ticketId, fullName, certificateName: "", email: `guest${n}-${run}@example.test`, phone: `+256 77${n} 000 10${n}`,
  organisation: "Example Ltd", jobTitle: "", memberNumber: "", attendance: "inPerson", invoiceOrganisation: false, consent: true, website: "",
});
const tokenOf = result => result.ticketPath.split("/").pop();

/** Moves a published event so it is happening now, after registration has closed. */
async function startNow(slug) {
  await db.doc(`publicEvents/${slug}`).update({
    startsAt: Timestamp.fromMillis(Date.now() - 3_600_000), endsAt: Timestamp.fromMillis(Date.now() + 6 * 3_600_000),
  });
}

test("desks admit each ticket once, hold unpaid places for an events officer and find people without a code", async () => {
  const slug = "check-in-" + run;
  const later = "later-" + run;
  await publishEvent(app, slug, { title: "Check-in day " + run });
  await publishEvent(app, later, { title: "Later event " + run });
  const amina = await registerForEvent(slug, person(1, "t-free", "Amina Nakato"));
  const brian = await registerForEvent(slug, person(2, "t-guest", "Brian Okello"));
  const carol = await registerForEvent(slug, person(3, "t-free", "Carol Atim"));
  const elsewhere = await registerForEvent(later, person(4, "t-free", "Dan Mugisha"));
  await startNow(slug);

  // The participant's email and ticket page carry the QR link.
  const mail = (await db.collection("mail").where("to", "==", `guest1-${run}@example.test`).get()).docs[0];
  assert.match(mail.get("message.text"), new RegExp(`https://events\\.example\\.test/tickets/${tokenOf(amina)}`));
  assert.equal((await ticketByToken(tokenOf(amina))).fullName, "Amina Nakato");
  assert.equal(await ticketByToken("x".repeat(32)), null);
  assert.equal(await ticketByToken("not-a-token"), null);

  const deskA = await signInWith(app, "desk-a", { checkInStaff: null }, run);
  const deskB = await signInWith(app, "desk-b", { checkInStaff: null }, run);
  const officer = await signInWith(app, "officer", { eventsOfficer: null }, run);
  const finance = await signInWith(app, "finance", { financeOfficer: null }, run);
  await assert.rejects(checkInEvents(finance.token), /cannot check in/);
  await assert.rejects(checkIn(finance.token, { slug, ticket: tokenOf(amina), desk: "Desk 1" }), /cannot check in/);

  // Only events happening around now are listed.
  const open = await checkInEvents(deskA.token);
  assert.equal(open.canManage, false);
  const listed = open.events.find(e => e.slug === slug);
  assert.deepEqual([listed.registered, listed.checkedIn], [3, 0]);
  assert.equal(open.events.some(e => e.slug === later), false);

  // Scanning the full link admits once; a second desk sees who admitted it.
  const first = await checkIn(deskA.token, { slug, ticket: `https://events.example.test${amina.ticketPath}`, desk: "Desk 1" });
  assert.equal(first.outcome, "checkedIn");
  assert.equal(first.checkedIn, 1);
  const again = await checkIn(deskB.token, { slug, ticket: tokenOf(amina), desk: "Desk 2" });
  assert.equal(again.outcome, "alreadyCheckedIn");
  assert.equal(again.attendee.checkIn.desk, "Desk 1");
  assert.equal(again.attendee.checkIn.by, deskA.email);
  assert.ok((await ticketByToken(tokenOf(amina))).checkedInAt);

  // Two desks scanning the same ticket at the same moment: exactly one admits.
  const race = await Promise.all([
    checkIn(deskA.token, { slug, ticket: tokenOf(carol), desk: "Desk 1" }),
    checkIn(deskB.token, { slug, ticket: tokenOf(carol), desk: "Desk 2" }),
  ]);
  assert.deepEqual(race.map(r => r.outcome).sort(), ["alreadyCheckedIn", "checkedIn"]);
  assert.equal((await checkInCounts(deskA.token, slug)).checkedIn, 2);

  // Unpaid places go to an events officer.
  const unpaid = await checkIn(deskA.token, { slug, ticket: tokenOf(brian), desk: "Desk 1" });
  assert.equal(unpaid.outcome, "paymentPending");
  assert.equal(unpaid.attendee.invoiceNumber, brian.invoiceNumber);
  await assert.rejects(checkIn(deskA.token, { slug, registrationId: unpaid.attendee.id, desk: "Desk 1", admitUnpaid: true }), /events officer/);
  const admitted = await checkIn(officer.token, { slug, registrationId: unpaid.attendee.id, desk: "Help desk", admitUnpaid: true });
  assert.equal(admitted.outcome, "checkedIn");
  assert.equal(admitted.attendee.checkIn.admittedUnpaid, true);

  // Wrong or unknown codes, and events whose check-in is not open.
  await assert.rejects(checkIn(deskA.token, { slug, ticket: tokenOf(elsewhere), desk: "Desk 1" }), new RegExp(`for Later event ${run}`));
  await assert.rejects(checkIn(deskA.token, { slug, ticket: "hello", desk: "Desk 1" }), /not an IIA Uganda ticket/);
  await assert.rejects(checkIn(deskA.token, { slug, ticket: "y".repeat(32), desk: "Desk 1" }), /not recognised/);
  await assert.rejects(checkIn(deskA.token, { slug: later, ticket: tokenOf(elsewhere), desk: "Desk 1" }), /opens on/);
  await assert.rejects(checkIn(deskA.token, { slug, ticket: tokenOf(amina), desk: " " }), /Name this desk/);

  // Search by name prefixes, phone number or invoice number; phone numbers stay masked.
  const byName = await findAttendees(deskB.token, slug, "brian ok");
  assert.deepEqual(byName.map(a => a.fullName), ["Brian Okello"]);
  assert.equal(byName[0].phoneHint, "••• 102");
  assert.equal("phone" in byName[0], false);
  assert.deepEqual((await findAttendees(deskB.token, slug, "0773000103")).map(a => a.fullName), ["Carol Atim"]);
  assert.deepEqual((await findAttendees(deskB.token, slug, brian.invoiceNumber)).map(a => a.fullName), ["Brian Okello"]);
  assert.deepEqual(await findAttendees(deskB.token, slug, "Dan"), []);

  // Undo: only whoever admitted the person, or an events officer.
  await assert.rejects(undoCheckIn(deskB.token, slug, first.attendee.id), /Only the person/);
  assert.equal((await undoCheckIn(deskA.token, slug, first.attendee.id)).checkedIn, 2);
  await assert.rejects(undoCheckIn(deskA.token, slug, first.attendee.id), /not checked in/);
  assert.equal((await undoCheckIn(officer.token, slug, admitted.attendee.id)).checkedIn, 1);

  const log = await db.collection("activityLog").where("area", "==", "checkIn").get();
  const mine = log.docs.filter(doc => String(doc.get("target")).startsWith(slug + "/")).map(doc => doc.get("action")).sort();
  assert.deepEqual(mine, ["checkin.admit", "checkin.admit", "checkin.admit", "checkin.undo", "checkin.undo"]);
});
