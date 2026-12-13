import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { getFirestore, Timestamp } from "firebase-admin/firestore";
import { adminApp } from "../../src/lib/firebase/admin.ts";
import { requestSignInLink } from "../../src/features/portal/service.ts";
import { registerForEvent } from "../../src/features/registrations/service.ts";
import { approvePayment, recordPayment } from "../../src/features/payments/service.ts";
import {
  certificateByToken, eventCertificates, issueCertificatesNow, issueEventCertificates, myCpd, openMyCertificate, verifyCertificate,
} from "../../src/features/certificates/service.ts";
import { addMemberWithEmail, publishEvent } from "../support/events.mjs";
import { idTokenFromLink, portalLinkFor, signInWith } from "../support/staff.mjs";

if (process.env.FIRESTORE_EMULATOR_HOST !== "127.0.0.1:8080" || process.env.FIREBASE_AUTH_EMULATOR_HOST !== "127.0.0.1:9099") {
  throw new Error("Run this suite using the documented Firebase emulators:exec command.");
}
process.env.FIREBASE_PROJECT_ID = "demo-iia-uganda";
process.env.SITE_URL = "https://members.example.test";
const run = randomUUID().slice(0, 8);
const app = adminApp();
const db = getFirestore(app);
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Kampala" }).format(new Date());

const person = (label, overrides = {}) => ({
  ticketId: "t-guest", fullName: `${label} ${run}`, certificateName: "", email: `${label.toLowerCase()}-${run}@example.test`,
  phone: "+256 700 000000", organisation: "Example Ltd", jobTitle: "Auditor", memberNumber: "",
  attendance: "inPerson", invoiceOrganisation: false, consent: true, website: "", ...overrides,
});
const entryRef = (slug, email) => db.collection(`eventRegistrations/${slug}/entries`).where("attendee.email", "==", email).limit(1).get().then(q => q.docs[0].ref);
const mailFor = async (email, category) => (await db.collection("mail").where("to", "==", email).get()).docs.filter(d => d.get("category") === category);

test("certificates go to paid and free participants who attended, once the event has ended", async () => {
  const slug = "cpd-" + run;
  await publishEvent(app, slug, { cpdHours: 6, title: "CPD conference " + run });
  const officer = await signInWith(app, "events", { eventsOfficer: null }, run);
  const finance = await signInWith(app, "finance", { financeOfficer: null }, run);
  const manager = await signInWith(app, "manager", { management: null }, run);

  const memberEmail = `mary-${run}@example.test`;
  await addMemberWithEmail(app, { globalId: "MC-" + run, email: memberEmail, name: "Mary Member" });
  const mary = await registerForEvent(slug, person("Mary", { email: memberEmail, certificateName: "Dr Mary Achola" }));
  const george = await registerForEvent(slug, person("George"));
  await registerForEvent(slug, person("Fiona", { ticketId: "t-free" }));
  await registerForEvent(slug, person("Noel", { ticketId: "t-free" }));
  await registerForEvent(slug, person("Olga", { ticketId: "t-free", attendance: "online" }));
  // Desks checked in Mary, George and Fiona; Noel did not come.
  for (const who of [memberEmail, `george-${run}@example.test`, `fiona-${run}@example.test`]) {
    await (await entryRef(slug, who)).update({ checkedIn: true, checkIn: { at: Timestamp.now(), desk: "test" } });
  }
  const pay = async (invoiceNumber, reference) => {
    const p = await recordPayment(finance.token, { invoiceNumber, method: "mtn", reference, amountUgx: 200000, paidOn: today, notes: "" });
    await approvePayment(manager.token, p.id);
  };
  await pay(mary.invoiceNumber, "CPD-M-" + run);

  // Before the event ends nothing is issued.
  await assert.rejects(issueCertificatesNow(officer.token, slug), /once the event has ended/);
  assert.equal((await issueEventCertificates(slug)).issued, 0);
  const ended = new Date(Date.now() - 2 * 864e5);
  await db.doc(`publicEvents/${slug}`).update({ startsAt: Timestamp.fromDate(new Date(ended.getTime() - 8 * 36e5)), endsAt: Timestamp.fromDate(ended) });

  const before = await eventCertificates(finance.token, slug);
  assert.deepEqual([before.ended, before.attended, before.awaitingPayment, before.issued, before.canIssue], [true, 4, 1, 0, false]);
  await assert.rejects(issueCertificatesNow(finance.token, slug), /Only the events team/);
  assert.deepEqual(await issueCertificatesNow(officer.token, slug), { issued: 3 }, "Mary (paid), Fiona (free) and Olga (online, free)");
  assert.deepEqual(await issueCertificatesNow(officer.token, slug), { issued: 0 }, "never issued twice");
  assert.equal((await mailFor(`noel-${run}@example.test`, "certificate.issued")).length, 0, "no-shows get nothing");
  assert.equal((await mailFor(`george-${run}@example.test`, "certificate.issued")).length, 0, "unpaid participants wait");

  // Mary's certificate: her certificate name, the event's CPD hours, a private link and a code anyone can check.
  const [mail] = await mailFor(memberEmail, "certificate.issued");
  assert.match(mail.get("message.text"), /for 6 hours of CPD/);
  const link = mail.get("message.text").match(/https:\/\/members\.example\.test\/certificates\/([\w-]{32})/);
  const certificate = await certificateByToken(link[1]);
  assert.deepEqual([certificate.name, certificate.cpdHours, certificate.eventTitle], ["Dr Mary Achola", 6, "CPD conference " + run]);
  assert.match(certificate.number, /^CERT-\d{4}-\d{6}$/);
  const typed = `${certificate.code.slice(0, 5).toLowerCase()}-${certificate.code.slice(5)}`;
  assert.deepEqual(await verifyCertificate(certificate.number.toLowerCase(), typed).then(v => [v.name, v.cpdHours]), ["Dr Mary Achola", 6]);
  assert.equal(await verifyCertificate(certificate.number, "AAAAAAAAAA"), null);
  assert.equal(await certificateByToken("x".repeat(32)), null);

  // George pays after the event: the next run issues his certificate.
  await pay(george.invoiceNumber, "CPD-G-" + run);
  assert.equal((await issueEventCertificates(slug)).issued, 1);
  assert.equal((await eventCertificates(officer.token, slug)).issued, 4);

  // Mary sees her CPD in the portal and can reopen the certificate; nobody else can.
  await requestSignInLink(memberEmail);
  const token = await idTokenFromLink(memberEmail, (await portalLinkFor(app, memberEmail)).link);
  const cpd = await myCpd(token);
  const year = cpd.years.find(y => y.entries.some(e => e.title === "CPD conference " + run));
  assert.ok(year.hours >= 6);
  assert.deepEqual(cpd.certificates.map(c => c.number), [certificate.number]);
  assert.match(await openMyCertificate(token, certificate.number), /^\/certificates\/[\w-]{32}$/);
  const otherEmail = `other-${run}@example.test`;
  await addMemberWithEmail(app, { globalId: "MO-" + run, email: otherEmail });
  await requestSignInLink(otherEmail);
  const other = await idTokenFromLink(otherEmail, (await portalLinkFor(app, otherEmail)).link);
  await assert.rejects(openMyCertificate(other, certificate.number), /Choose a certificate/);
  assert.deepEqual((await myCpd(other)).years, []);
});
