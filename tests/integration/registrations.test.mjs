import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { getFirestore } from "firebase-admin/firestore";
import { adminApp } from "../../src/lib/firebase/admin.ts";
import { invoiceByToken, listRegistrations, registerForEvent, registrationAvailability } from "../../src/features/registrations/service.ts";
import { addMember, kampalaLocal, publishEvent } from "../support/events.mjs";
import { signInWith } from "../support/staff.mjs";

const projectId = "demo-iia-uganda";
if (process.env.FIRESTORE_EMULATOR_HOST !== "127.0.0.1:8080" || process.env.FIREBASE_AUTH_EMULATOR_HOST !== "127.0.0.1:9099") {
  throw new Error("Run this suite using the documented Firebase emulators:exec command.");
}
process.env.FIREBASE_PROJECT_ID = projectId;
process.env.IIA_NOTIFICATIONS_EMAIL = "secretariat@example.test";
process.env.SITE_URL = "https://events.example.test";
const run = randomUUID().slice(0, 8);
const app = adminApp();
const db = getFirestore(app);

const person = (n, overrides = {}) => ({
  ticketId: "t-guest", fullName: `Participant ${n}`, certificateName: "", email: `p${n}-${run}@example.test`,
  phone: "+256 700 000000", organisation: "Example Ltd", jobTitle: "Auditor", memberNumber: "",
  attendance: "inPerson", invoiceOrganisation: false, consent: true, website: "", ...overrides,
});

test("participants register, receive invoices and are checked against the member register", async () => {
  const slug = "conference-" + run;
  await publishEvent(app, slug, { capacity: 6 });
  await addMember(app, "GA-" + run, "active");
  await addMember(app, "GI-" + run, "inactive");

  // Non-member ticket: invoice issued, place held, emails queued.
  const first = await registerForEvent(slug, person(1, { invoiceOrganisation: true }));
  assert.equal(first.paymentStatus, "unpaid");
  assert.match(first.invoiceNumber, /^INV-\d{4}-\d{6}$/);
  const invoice = await invoiceByToken(first.invoicePath.split("/").pop());
  assert.equal(invoice.number, first.invoiceNumber);
  assert.equal(invoice.totalUgx, 200000);
  assert.equal(invoice.billTo.organisation, "Example Ltd");
  assert.equal(invoice.status, "unpaid");
  assert.equal(await invoiceByToken("x".repeat(32)), null);
  assert.equal(await invoiceByToken("../invoices"), null);
  const mail = await db.collection("mail").where("message.subject", "==", "Registration received: Registration test").get();
  const toParticipant = mail.docs.find(doc => doc.get("to") === `p1-${run}@example.test`);
  assert.ok(toParticipant.get("message.text").includes(`https://events.example.test${first.invoicePath}`));
  const toStaff = await db.collection("mail").where("to", "==", "secretariat@example.test").get();
  assert.ok(toStaff.docs.some(doc => doc.get("message.text").includes(first.invoiceNumber)));

  // Duplicates are matched case-insensitively.
  await assert.rejects(registerForEvent(slug, person(1, { email: `P1-${run}@EXAMPLE.test` })), /already registered/);

  // Member tickets need an active register entry.
  await assert.rejects(registerForEvent(slug, person(2, { ticketId: "t-member", memberNumber: "unknown-" + run })), /could not confirm active/);
  await assert.rejects(registerForEvent(slug, person(2, { ticketId: "t-member", memberNumber: "GI-" + run })), /could not confirm active/);
  const member = await registerForEvent(slug, person(2, { ticketId: "t-member", memberNumber: "GA-" + run }));
  assert.equal(member.amountUgx, 150000);
  const numbers = [first.invoiceNumber, member.invoiceNumber].map(n => Number(n.slice(-6)));
  assert.ok(numbers[1] > numbers[0], "invoice numbers increase");

  // Free tickets need no invoice.
  const free = await registerForEvent(slug, person(3, { ticketId: "t-free" }));
  assert.equal(free.paymentStatus, "notRequired");
  assert.equal(free.invoicePath, null);

  // The last places are allocated once, even under concurrent submissions.
  await registerForEvent(slug, person(4));
  const race = await Promise.allSettled([5, 6, 7].map(n => registerForEvent(slug, person(n))));
  assert.equal(race.filter(r => r.status === "fulfilled").length, 2);
  assert.match(race.find(r => r.status === "rejected").reason.message, /fully booked/);
  assert.equal((await registrationAvailability(slug)).closedReason, "This event is fully booked.");
  assert.equal((await db.doc(`eventRegistrations/${slug}`).get()).get("registered"), 6);

  // Staff access to the list follows permissions.
  const editor = await signInWith(app, "editor", { websiteEditor: null }, run);
  const finance = await signInWith(app, "finance", { financeOfficer: null }, run);
  await assert.rejects(listRegistrations(editor.token, slug), /cannot view event registrations/);
  const list = await listRegistrations(finance.token, slug);
  assert.equal(list.registered, 6);
  assert.equal(list.capacity, 6);
  assert.equal(list.items.length, 6);
  const verified = list.items.find(r => r.attendee.memberNumber === "GA-" + run);
  assert.equal(verified.memberVerified, true);
  assert.equal(list.items.filter(r => r.paymentStatus === "unpaid").length, 5);

  // None of this data is readable from a browser client.
  const base = `http://127.0.0.1:8080/v1/projects/${projectId}/databases/(default)/documents/`;
  for (const path of [`invoices/${first.invoiceNumber}`, `eventRegistrations/${slug}`, `mail/${toParticipant.id}`]) {
    assert.equal((await fetch(base + path)).status, 403);
  }
});

test("registration is refused after the deadline and for unknown events", async () => {
  const slug = "closed-" + run;
  await publishEvent(app, slug, { startLocal: kampalaLocal(-2, 9), endLocal: kampalaLocal(-2, 17) });
  await assert.rejects(registerForEvent(slug, person(8)), /has closed/);
  await assert.rejects(registerForEvent("missing-" + run, person(8)), /not open for registration/);
  await assert.rejects(registerForEvent("Bad/Slug", person(8)), /not open for registration/);
  assert.equal(await registrationAvailability("Bad/Slug"), null);
});
