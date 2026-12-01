import "server-only";
import { createHash } from "node:crypto";
import { FieldValue, Timestamp, getFirestore, type DocumentSnapshot, type Firestore } from "firebase-admin/firestore";
import { adminApp } from "../../lib/firebase/admin.ts";
import { recordActivity } from "../../lib/staff/activity.ts";
import { staffContext, type StaffContext } from "../../lib/staff/context.ts";
import { WorkflowError } from "../../lib/staff/error.ts";
import { formatKampalaDateTime } from "../../lib/format/dates.ts";
import { permissionsOf, type Actor } from "../access/model.ts";
import { readStaffRecord } from "../access/store.ts";
import { parsePublicEvent, slugFormat } from "../events/public-event-record.ts";
import type { EventFormat } from "../staff-events/model.ts";
import type { Attendance, PaymentStatus } from "../registrations/model.ts";
import {
  checkInOutcome, checkInWindow, isCheckInOpen, maskPhone, matchesQuery, parseAttendeeQuery, requireUndoAllowed,
  ticketTokenFormat, ticketTokenFrom, validateDesk, type CheckInOutcome,
} from "./model.ts";

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const adminDate = (value: unknown) => value instanceof Timestamp ? value.toDate() : null;
const registrationIdFormat = /^[a-f0-9]{64}$/;
const searchLimit = 20;

function requireSlug(slug: unknown): string {
  if (typeof slug !== "string" || slug.length > 100 || !slugFormat.test(slug)) throw new WorkflowError("Choose an event.");
  return slug;
}

function requireRegistrationId(id: unknown): string {
  if (typeof id !== "string" || !registrationIdFormat.test(id)) throw new WorkflowError("Choose a participant.");
  return id;
}

async function checkInPermissions(ctx: StaffContext) {
  const granted = permissionsOf(readStaffRecord(await ctx.access.get()), new Date());
  if (!granted.has("checkin.scan")) throw new WorkflowError("Your account cannot check in participants.");
  return { canManage: granted.has("checkin.manage") };
}

function entries(db: Firestore, slug: string) {
  return db.collection(`eventRegistrations/${slug}/entries`);
}

async function checkedInCount(db: Firestore, slug: string): Promise<number> {
  const result = await entries(db, slug).where("checkedIn", "==", true).count().get();
  return result.data().count;
}

export interface AttendeeCard {
  id: string;
  fullName: string;
  organisation: string;
  ticketName: string;
  attendance: Attendance;
  paymentStatus: PaymentStatus;
  invoiceNumber: string | null;
  /** Last digits only, for confirming identity at the desk. */
  phoneHint: string;
  memberVerified: boolean;
  checkIn: { at: string; by: string; byUid: string; desk: string; admittedUnpaid: boolean } | null;
}

function card(doc: DocumentSnapshot): AttendeeCard {
  const checkIn = doc.get("checkIn") as { at: unknown; by: Actor; desk: string; admittedUnpaid: boolean } | null;
  return {
    id: doc.id,
    fullName: String(doc.get("attendee.fullName")),
    organisation: String(doc.get("attendee.organisation") ?? ""),
    ticketName: String(doc.get("ticket.name")),
    attendance: doc.get("attendee.attendance"),
    paymentStatus: doc.get("payment.status"),
    invoiceNumber: doc.get("invoiceNumber") ?? null,
    phoneHint: maskPhone(String(doc.get("attendee.phone") ?? "")),
    memberVerified: Boolean(doc.get("memberId")),
    checkIn: doc.get("checkedIn") === true && checkIn ? {
      at: (adminDate(checkIn.at) ?? new Date()).toISOString(),
      by: checkIn.by.email ?? checkIn.by.uid, byUid: checkIn.by.uid,
      desk: checkIn.desk, admittedUnpaid: Boolean(checkIn.admittedUnpaid),
    } : null,
  };
}

/** Events whose check-in is open now, with live counts, soonest first. */
export async function checkInEvents(token: string) {
  const ctx = await staffContext(token);
  const { canManage } = await checkInPermissions(ctx);
  const now = new Date();
  const candidates = await ctx.db.collection("publicEvents")
    .where("endsAt", ">=", Timestamp.fromMillis(now.getTime() - 24 * 3_600_000)).orderBy("endsAt").limit(50).get();
  const open = candidates.docs
    .map(doc => parsePublicEvent(doc.id, doc.data(), adminDate))
    .filter(event => isCheckInOpen(event, now))
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
  const events = await Promise.all(open.map(async event => {
    const [stats, checkedIn] = await Promise.all([ctx.db.doc(`eventRegistrations/${event.slug}`).get(), checkedInCount(ctx.db, event.slug)]);
    return {
      slug: event.slug, title: event.title, startsAt: event.startsAt.toISOString(), endsAt: event.endsAt.toISOString(),
      venue: event.venue, registered: Number(stats.get("registered") ?? 0), checkedIn,
    };
  }));
  return { canManage, me: ctx.actor.uid, events };
}

/** Live counts for one event, polled by every desk. */
export async function checkInCounts(token: string, slug: string) {
  const ctx = await staffContext(token);
  await checkInPermissions(ctx);
  requireSlug(slug);
  const [stats, checkedIn] = await Promise.all([ctx.db.doc(`eventRegistrations/${slug}`).get(), checkedInCount(ctx.db, slug)]);
  return { registered: Number(stats.get("registered") ?? 0), checkedIn };
}

/** Finds participants by name, phone number or invoice number, for people without their QR code. */
export async function findAttendees(token: string, slug: string, text: string): Promise<AttendeeCard[]> {
  const ctx = await staffContext(token);
  await checkInPermissions(ctx);
  const query = parseAttendeeQuery(text);
  const found = await entries(ctx.db, requireSlug(slug)).where("search", "array-contains", query.key).limit(100).get();
  return found.docs
    .filter(doc => matchesQuery(String(doc.get("attendee.fullName")), query))
    .map(card)
    .sort((a, b) => a.fullName.localeCompare(b.fullName))
    .slice(0, searchLimit);
}

export interface CheckInRequest {
  slug: string;
  /** What the desk scanned or typed: a ticket link or token. */
  ticket?: string;
  /** A participant chosen from search results. */
  registrationId?: string;
  desk: string;
  /** An events officer admitting someone whose payment is pending. */
  admitUnpaid?: boolean;
}

export interface CheckInResult {
  outcome: CheckInOutcome;
  attendee: AttendeeCard;
  checkedIn: number;
}

/** Finds which registration a scanned ticket belongs to, refusing tickets for other events. */
async function registrationFromTicket(db: Firestore, slug: string, scanned: unknown): Promise<string> {
  const ticket = ticketTokenFrom(scanned);
  if (!ticket) throw new WorkflowError("That is not an IIA Uganda ticket code. Search for the participant by name instead.");
  const access = await db.doc(`ticketAccess/${sha256(ticket)}`).get();
  if (!access.exists) throw new WorkflowError("This ticket was not recognised. Search for the participant by name instead.");
  if (access.get("eventSlug") !== slug) {
    const other = await db.doc(`publicEvents/${access.get("eventSlug")}`).get();
    throw new WorkflowError(`This ticket is for ${other.exists ? other.get("title") : "a different event"}, not this one.`);
  }
  return String(access.get("registrationId"));
}

/**
 * Checks one participant in. Desks work in parallel; the transaction makes
 * sure a ticket is admitted once, and a second scan reports who admitted it.
 */
export async function checkIn(token: string, request: CheckInRequest): Promise<CheckInResult> {
  const ctx = await staffContext(token);
  const { db } = ctx;
  const slug = requireSlug(request?.slug);
  const desk = validateDesk(request.desk);
  const registrationId = request.registrationId !== undefined
    ? requireRegistrationId(request.registrationId)
    : await registrationFromTicket(db, slug, request.ticket);
  const registrationRef = db.doc(`eventRegistrations/${slug}/entries/${registrationId}`);

  const { outcome, attendee } = await db.runTransaction(async tx => {
    const now = new Date();
    const granted = permissionsOf(readStaffRecord(await tx.get(ctx.access)), now);
    if (!granted.has("checkin.scan")) throw new WorkflowError("Your account cannot check in participants.");
    const eventSnapshot = await tx.get(db.doc(`publicEvents/${slug}`));
    if (!eventSnapshot.exists) throw new WorkflowError("This event is not available for check-in.");
    const event = parsePublicEvent(slug, eventSnapshot.data()!, adminDate);
    if (!isCheckInOpen(event, now)) {
      const { opensAt, closesAt } = checkInWindow(event);
      throw new WorkflowError(now < opensAt ? `Check-in for this event opens on ${formatKampalaDateTime(opensAt)}.`
        : `Check-in for this event closed on ${formatKampalaDateTime(closesAt)}.`);
    }
    const registration = await tx.get(registrationRef);
    if (!registration.exists) throw new WorkflowError("This registration was not found. Search for the participant by name instead.");
    const paymentStatus = registration.get("payment.status") as PaymentStatus;
    const outcome = checkInOutcome({ checkedIn: registration.get("checkedIn") === true, paymentStatus },
      { admitUnpaid: request.admitUnpaid === true, canManage: granted.has("checkin.manage") });
    if (outcome !== "checkedIn") return { outcome, attendee: card(registration) };

    const admittedUnpaid = paymentStatus === "unpaid";
    tx.update(registrationRef, { checkedIn: true, checkIn: { at: FieldValue.serverTimestamp(), by: ctx.actor, desk, admittedUnpaid } });
    const name = String(registration.get("attendee.fullName"));
    recordActivity(tx, db, ctx.actor, {
      area: "checkIn", action: "checkin.admit", target: `${slug}/${registrationId}`,
      summary: `Checked in ${name} at ${desk} for ${event.title}${admittedUnpaid ? " (payment pending)" : ""}`,
    });
    const attendee = card(registration);
    attendee.checkIn = { at: now.toISOString(), by: ctx.actor.email ?? ctx.actor.uid, byUid: ctx.actor.uid, desk, admittedUnpaid };
    return { outcome, attendee };
  });
  return { outcome, attendee, checkedIn: await checkedInCount(db, slug) };
}

/** Reverses a check-in made in error. */
export async function undoCheckIn(token: string, slug: string, registrationId: string) {
  const ctx = await staffContext(token);
  const { db } = ctx;
  const registrationRef = db.doc(`eventRegistrations/${requireSlug(slug)}/entries/${requireRegistrationId(registrationId)}`);
  await db.runTransaction(async tx => {
    const granted = permissionsOf(readStaffRecord(await tx.get(ctx.access)), new Date());
    if (!granted.has("checkin.scan")) throw new WorkflowError("Your account cannot check in participants.");
    const registration = await tx.get(registrationRef);
    if (!registration.exists) throw new WorkflowError("This registration was not found.");
    const checkIn = registration.get("checkedIn") === true ? registration.get("checkIn") as { by: Actor; desk: string } : null;
    requireUndoAllowed(checkIn, ctx.actor.uid, granted.has("checkin.manage"));
    tx.update(registrationRef, { checkedIn: false, checkIn: null });
    recordActivity(tx, db, ctx.actor, {
      area: "checkIn", action: "checkin.undo", target: `${slug}/${registrationId}`,
      summary: `Undid the check-in of ${registration.get("attendee.fullName")} (made at ${checkIn!.desk} by ${checkIn!.by.email ?? checkIn!.by.uid})`,
    });
  });
  return { checkedIn: await checkedInCount(db, slug) };
}

export interface TicketView {
  event: { title: string; startsAt: string; endsAt: string; format: EventFormat; venue: string };
  fullName: string;
  organisation: string;
  ticketName: string;
  attendance: Attendance;
  paymentStatus: PaymentStatus;
  invoiceNumber: string | null;
  checkedInAt: string | null;
}

/** Reads a ticket through its private link. Unknown or malformed tokens return null. */
export async function ticketByToken(token: string): Promise<TicketView | null> {
  if (typeof token !== "string" || !ticketTokenFormat.test(token)) return null;
  const db = getFirestore(adminApp());
  const access = await db.doc(`ticketAccess/${sha256(token)}`).get();
  if (!access.exists) return null;
  const slug = String(access.get("eventSlug"));
  const [event, registration] = await Promise.all([
    db.doc(`publicEvents/${slug}`).get(),
    db.doc(`eventRegistrations/${slug}/entries/${access.get("registrationId")}`).get(),
  ]);
  if (!event.exists || !registration.exists) return null;
  const parsed = parsePublicEvent(slug, event.data()!, adminDate);
  return {
    event: { title: parsed.title, startsAt: parsed.startsAt.toISOString(), endsAt: parsed.endsAt.toISOString(), format: parsed.format, venue: parsed.venue },
    fullName: String(registration.get("attendee.fullName")),
    organisation: String(registration.get("attendee.organisation") ?? ""),
    ticketName: String(registration.get("ticket.name")),
    attendance: registration.get("attendee.attendance"),
    paymentStatus: registration.get("payment.status"),
    invoiceNumber: registration.get("invoiceNumber") ?? null,
    checkedInAt: registration.get("checkedIn") === true ? adminDate(registration.get("checkIn.at"))?.toISOString() ?? null : null,
  };
}
