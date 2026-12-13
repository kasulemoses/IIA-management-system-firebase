import "server-only";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { FieldValue, Timestamp, getFirestore, type DocumentReference, type DocumentSnapshot, type Firestore } from "firebase-admin/firestore";
import { adminApp } from "../../lib/firebase/admin.ts";
import { queueMail } from "../../lib/mail/outbox.ts";
import { siteUrl } from "../../lib/site-url.ts";
import { recordActivity } from "../../lib/staff/activity.ts";
import { staffContext } from "../../lib/staff/context.ts";
import { WorkflowError } from "../../lib/staff/error.ts";
import { permissionsOf, type Actor } from "../access/model.ts";
import { readStaffRecord } from "../access/store.ts";
import { formatEventSchedule } from "../events/event-time.ts";
import { InvalidEvent, parsePublicEvent, slugFormat, type PublicEvent } from "../events/public-event-record.ts";
import { historyForMember } from "../history/service.ts";
import { issuer } from "../invoices/model.ts";
import { normaliseCode, signatory, verificationCode } from "../letters/model.ts";
import { findMember, memberIdentity } from "../portal/service.ts";
import { kampalaYear, type PaymentStatus } from "../registrations/model.ts";
import {
  certificateEligibility, certificateNumberFormat, cpdByYear, formatCertificateNumber, formatHours, issueWindowDays, type CpdEntry,
} from "./model.ts";

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const toDate = (value: unknown) => value instanceof Timestamp ? value.toDate() : null;
const tokenFormat = /^[A-Za-z0-9_-]{32}$/;
const kampalaDay = (date: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Kampala" }).format(date);
export const systemActor: Actor = { uid: "system:certificates", email: null };

async function readEvent(db: Firestore, slug: string): Promise<PublicEvent | null> {
  const doc = await db.doc(`publicEvents/${slug}`).get();
  if (!doc.exists) return null;
  try { return parsePublicEvent(slug, doc.data()!, toDate); } catch (error) { if (error instanceof InvalidEvent) return null; throw error; }
}

/**
 * Issues one participant's certificate if they qualify and have none yet.
 * Everything is re-checked inside the transaction, and a key per
 * registration makes a second issue impossible.
 */
async function issueOne(db: Firestore, event: PublicEvent, entryRef: DocumentReference, now: Date): Promise<boolean> {
  const keyRef = db.doc(`certificateKeys/${event.slug}__${entryRef.id}`);
  const year = kampalaYear(now);
  const counterRef = db.doc(`counters/certificates-${year}`);
  return db.runTransaction(async tx => {
    const [entry, key] = await Promise.all([tx.get(entryRef), tx.get(keyRef)]);
    if (!entry.exists || key.exists) return false;
    const eligibility = certificateEligibility(
      { checkedIn: entry.get("checkedIn") === true, online: entry.get("attendee.attendance") === "online", paymentStatus: entry.get("payment.status") as PaymentStatus },
      event, now);
    if (eligibility !== "eligible") return false;
    const counter = await tx.get(counterRef);

    // Reads are done; writes follow.
    const sequence = Number(counter.get("next") ?? 1);
    const number = formatCertificateNumber(year, sequence);
    const email = String(entry.get("attendee.email"));
    const name = String(entry.get("attendee.certificateName") || entry.get("attendee.fullName"));
    const linkToken = randomBytes(24).toString("base64url");
    tx.set(counterRef, { next: sequence + 1, updatedAt: FieldValue.serverTimestamp() });
    tx.create(keyRef, { number });
    tx.create(db.doc(`certificates/${number}`), {
      number, eventSlug: event.slug, registrationId: entryRef.id, name, email, emailHash: sha256(email),
      memberId: entry.get("memberId") ?? null, eventTitle: event.title, venue: event.format === "online" ? "Online" : event.venue,
      startsAt: Timestamp.fromDate(event.startsAt), endsAt: Timestamp.fromDate(event.endsAt), eventDate: kampalaDay(event.startsAt),
      cpdHours: event.cpdHours, code: verificationCode(randomBytes(16)), issuedAt: FieldValue.serverTimestamp(),
    });
    tx.create(db.doc(`certificateAccess/${sha256(linkToken)}`), { number, issuedVia: "email", issuedAt: FieldValue.serverTimestamp() });
    queueMail(tx, db, {
      to: email, category: "certificate.issued", subject: `Your certificate of attendance: ${event.title}`,
      text: [
        `Dear ${name},`, "",
        `Thank you for attending ${event.title}. Your certificate of attendance${event.cpdHours > 0 ? `, for ${formatHours(event.cpdHours)} of CPD,` : ""} is ready:`,
        `${siteUrl()}/certificates/${linkToken}`, "",
        "Keep this link private. You can print the certificate or save it as a PDF. Members can also find it in the member portal.",
        "", "IIA Uganda",
      ].join("\n"),
    });
    return true;
  });
}

/** Participants who attended: checked in at a desk, or registered to attend online. */
async function attendedEntries(db: Firestore, slug: string) {
  const entries = db.collection(`eventRegistrations/${slug}/entries`);
  const [desk, online] = await Promise.all([
    entries.where("checkedIn", "==", true).select("payment").get(),
    entries.where("attendee.attendance", "==", "online").select("payment").get(),
  ]);
  const byId = new Map([...desk.docs, ...online.docs].map(d => [d.id, d]));
  return [...byId.values()];
}

/** Issues every certificate due for one event. Safe to run repeatedly. */
export async function issueEventCertificates(slug: string, now = new Date()) {
  const db = getFirestore(adminApp());
  const event = await readEvent(db, slug);
  if (!event || event.endsAt > now) return { slug, issued: 0 };
  const due = (await attendedEntries(db, slug)).filter(d => d.get("payment.status") !== "unpaid");
  const existing = await db.collection("certificates").where("eventSlug", "==", slug).select("registrationId").get();
  const issuedKeys = new Set(existing.docs.map(d => String(d.get("registrationId"))));
  let issued = 0;
  // One at a time: every certificate takes the next number from the same counter.
  for (const entry of due) if (!issuedKeys.has(entry.id) && await issueOne(db, event, entry.ref, now)) issued++;
  return { slug, issued };
}

/** The daily run: certificates for every event that ended in the last `issueWindowDays` days. */
export async function runCertificates(now = new Date(), actor: Actor = systemActor) {
  const db = getFirestore(adminApp());
  const since = new Date(now.getTime() - issueWindowDays * 864e5);
  const events = await db.collection("publicEvents").where("startsAt", ">=", Timestamp.fromDate(since)).where("startsAt", "<=", Timestamp.fromDate(now)).select().get();
  let issued = 0;
  for (const event of events.docs) issued += (await issueEventCertificates(event.id, now)).issued;
  if (issued) {
    await db.runTransaction(async tx => recordActivity(tx, db, actor, {
      area: "events", action: "certificates.issue", target: kampalaDay(now),
      summary: `${issued} ${issued === 1 ? "certificate" : "certificates"} of attendance issued`,
    }));
  }
  return { date: kampalaDay(now), events: events.size, issued };
}

function requireSlug(slug: unknown): string {
  if (typeof slug !== "string" || !slugFormat.test(slug)) throw new WorkflowError("Choose an event.");
  return slug;
}

/** Certificate progress for one event, for the event report. */
export async function eventCertificates(token: string, slugInput: string) {
  const ctx = await staffContext(token);
  const granted = permissionsOf(readStaffRecord(await ctx.access.get()), new Date());
  if (!granted.has("registrations.read")) throw new WorkflowError("Your account cannot view this event's certificates.");
  const slug = requireSlug(slugInput);
  const event = await readEvent(ctx.db, slug);
  if (!event) throw new WorkflowError("That event is not published.");
  const [attended, issued] = await Promise.all([
    attendedEntries(ctx.db, slug),
    ctx.db.collection("certificates").where("eventSlug", "==", slug).count().get(),
  ]);
  return {
    ended: event.endsAt <= new Date(), cpdHours: event.cpdHours,
    attended: attended.length, awaitingPayment: attended.filter(d => d.get("payment.status") === "unpaid").length,
    issued: issued.data().count, canIssue: granted.has("events.publish") || granted.has("checkin.manage"),
  };
}

/** Issues this event's due certificates straight away, for the events team. */
export async function issueCertificatesNow(token: string, slugInput: string) {
  const ctx = await staffContext(token);
  const granted = permissionsOf(readStaffRecord(await ctx.access.get()), new Date());
  if (!granted.has("events.publish") && !granted.has("checkin.manage")) throw new WorkflowError("Only the events team can issue certificates.");
  const slug = requireSlug(slugInput);
  const event = await readEvent(ctx.db, slug);
  if (!event) throw new WorkflowError("That event is not published.");
  if (event.endsAt > new Date()) throw new WorkflowError("Certificates are issued once the event has ended.");
  const { issued } = await issueEventCertificates(slug);
  if (issued) {
    await ctx.db.runTransaction(async tx => recordActivity(tx, ctx.db, ctx.actor, {
      area: "events", action: "certificates.issue", target: slug,
      summary: `${issued} ${issued === 1 ? "certificate" : "certificates"} of attendance issued for ${event.title}`,
    }));
  }
  return { issued };
}

export interface CertificateView {
  number: string; name: string; eventTitle: string; schedule: string; venue: string; cpdHours: number;
  issuedAt: string; code: string; verifyUrl: string; signatory: { name: string; title: string }; issuer: ReturnType<typeof issuer>;
}

function view(doc: DocumentSnapshot): CertificateView {
  const code = String(doc.get("code"));
  return {
    number: doc.id, name: doc.get("name"), eventTitle: doc.get("eventTitle"), venue: doc.get("venue"), cpdHours: Number(doc.get("cpdHours")),
    schedule: formatEventSchedule(toDate(doc.get("startsAt"))!, toDate(doc.get("endsAt"))!),
    issuedAt: (toDate(doc.get("issuedAt")) ?? new Date()).toISOString(), code,
    verifyUrl: `${siteUrl()}/verify?number=${encodeURIComponent(doc.id)}&code=${code}`, signatory: signatory(), issuer: issuer(),
  };
}

export async function certificateByToken(token: string): Promise<CertificateView | null> {
  if (typeof token !== "string" || !tokenFormat.test(token)) return null;
  const db = getFirestore(adminApp());
  const access = await db.doc(`certificateAccess/${sha256(token)}`).get();
  if (!access.exists) return null;
  const doc = await db.doc(`certificates/${access.get("number")}`).get();
  return doc.exists ? view(doc) : null;
}

/** Public check by number and code; any mismatch gives the same answer. */
export async function verifyCertificate(numberInput: string, codeInput: string) {
  const number = String(numberInput ?? "").trim().toUpperCase();
  const code = normaliseCode(codeInput);
  if (!certificateNumberFormat.test(number) || !code) return null;
  const doc = await getFirestore(adminApp()).doc(`certificates/${number}`).get();
  if (!doc.exists) return null;
  const stored = Buffer.from(String(doc.get("code")));
  if (stored.length !== code.length || !timingSafeEqual(stored, Buffer.from(code))) return null;
  const v = view(doc);
  return { number, name: v.name, eventTitle: v.eventTitle, schedule: v.schedule, cpdHours: v.cpdHours, issuedOn: v.issuedAt };
}

/** The signed-in member's certificates and CPD hours by year, including imported attendance. */
export async function myCpd(token: string) {
  const email = await memberIdentity(token);
  const db = getFirestore(adminApp());
  const member = await findMember(db, email);
  if (!member) throw new WorkflowError("No member record matches your email address.");
  const [certificates, history] = await Promise.all([
    db.collection("certificates").where("emailHash", "==", sha256(email)).get(),
    historyForMember(db, { globalId: member.get("globalId") ?? null, email }),
  ]);
  const entries: CpdEntry[] = [
    ...certificates.docs.map(d => ({ date: String(d.get("eventDate")), title: String(d.get("eventTitle")), hours: Number(d.get("cpdHours")), source: "certificate" as const })),
    ...history.attendance.filter(a => a.attended && (a.cpdHours ?? 0) > 0)
      .map(a => ({ date: a.eventDate, title: a.eventTitle, hours: Number(a.cpdHours), source: "imported" as const })),
  ];
  return {
    years: cpdByYear(entries),
    certificates: certificates.docs.map(d => ({ number: d.id, eventTitle: String(d.get("eventTitle")), eventDate: String(d.get("eventDate")), cpdHours: Number(d.get("cpdHours")) }))
      .sort((a, b) => b.eventDate.localeCompare(a.eventDate)),
  };
}

/** A fresh private link to one of the signed-in member's own certificates. */
export async function openMyCertificate(token: string, number: string) {
  if (typeof number !== "string" || !certificateNumberFormat.test(number)) throw new WorkflowError("Choose a certificate.");
  const email = await memberIdentity(token);
  const db = getFirestore(adminApp());
  const doc = await db.doc(`certificates/${number}`).get();
  if (!doc.exists || doc.get("emailHash") !== sha256(email)) throw new WorkflowError("Choose a certificate.");
  const linkToken = randomBytes(24).toString("base64url");
  await db.doc(`certificateAccess/${sha256(linkToken)}`).create({ number, issuedVia: "portal", issuedAt: FieldValue.serverTimestamp() });
  return `/certificates/${linkToken}`;
}

