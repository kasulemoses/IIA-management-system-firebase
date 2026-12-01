import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { FieldValue, Timestamp, getFirestore, type DocumentSnapshot } from "firebase-admin/firestore";
import { adminApp } from "../../lib/firebase/admin.ts";
import { notificationsAddress, queueMail } from "../../lib/mail/outbox.ts";
import { siteUrl } from "../../lib/site-url.ts";
import { staffContext } from "../../lib/staff/context.ts";
import { WorkflowError } from "../../lib/staff/error.ts";
import { requirePermission } from "../access/model.ts";
import { searchKeys } from "../check-in/model.ts";
import { readStaffRecord } from "../access/store.ts";
import { formatEventSchedule, formatUgx } from "../events/event-time.ts";
import { parsePublicEvent, slugFormat } from "../events/public-event-record.ts";
import { invoiceStatusLabels, issuer, type InvoiceLine, type InvoiceStatus, type InvoiceView } from "../invoices/model.ts";
import {
  checkRegistration, formatInvoiceNumber, isMemberInGoodStanding, kampalaYear, normaliseEmail,
  registrationClosedReason, type Attendee, type PaymentStatus, type RegistrationInput,
} from "./model.ts";

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const adminDate = (value: unknown) => value instanceof Timestamp ? value.toDate() : null;
const tokenFormat = /^[A-Za-z0-9_-]{32}$/;
const pageSize = 50;

function database() {
  return getFirestore(adminApp());
}

function requireSlug(slug: unknown): string {
  if (typeof slug !== "string" || slug.length > 100 || !slugFormat.test(slug)) {
    throw new WorkflowError("This event is not open for registration.");
  }
  return slug;
}

export interface RegistrationResult {
  eventTitle: string;
  ticketName: string;
  amountUgx: number;
  paymentStatus: PaymentStatus;
  invoiceNumber: string | null;
  /** Path of the private invoice page, shown once and emailed to the participant. */
  invoicePath: string | null;
  /** Path of the private ticket page with the check-in QR code, also emailed. */
  ticketPath: string;
}

/** What the public registration page needs before showing the form. */
export async function registrationAvailability(slug: string) {
  if (typeof slug !== "string" || slug.length > 100 || !slugFormat.test(slug)) return null;
  const db = database();
  const [event, stats] = await Promise.all([
    db.doc(`publicEvents/${slug}`).get(),
    db.doc(`eventRegistrations/${slug}`).get(),
  ]);
  if (!event.exists) return null;
  const parsed = parsePublicEvent(slug, event.data()!, adminDate);
  return { event: parsed, closedReason: registrationClosedReason(parsed, Number(stats.get("registered") ?? 0), new Date()) };
}

/**
 * Registers one participant and, for a paid ticket, issues an invoice. One
 * transaction checks the published event, capacity, duplicate email and
 * membership, then writes the registration, ticket, invoice, counters and emails.
 * Places are held without payment, as IIA Uganda requested (§9.5–9.6).
 */
export async function registerForEvent(slug: string, input: RegistrationInput): Promise<RegistrationResult> {
  const db = database();
  requireSlug(slug);
  const email = normaliseEmail(input?.email);
  const eventRef = db.doc(`publicEvents/${slug}`);
  const statsRef = db.doc(`eventRegistrations/${slug}`);
  const registrationRef = statsRef.collection("entries").doc(sha256(email));

  return db.runTransaction(async tx => {
    const now = new Date();
    const eventSnapshot = await tx.get(eventRef);
    if (!eventSnapshot.exists) throw new WorkflowError("This event is not open for registration.");
    const event = parsePublicEvent(slug, eventSnapshot.data()!, adminDate);
    const stats = await tx.get(statsRef);
    const registered = Number(stats.get("registered") ?? 0);
    const closed = registrationClosedReason(event, registered, now);
    if (closed) throw new WorkflowError(closed);

    const { ticket, attendee, invoiceOrganisation } = checkRegistration(input, event);
    if ((await tx.get(registrationRef)).exists) {
      throw new WorkflowError("This email address is already registered for this event. Check your email for your invoice, or contact IIA Uganda.");
    }

    let memberId: string | null = null;
    if (ticket.audience === "member") {
      const link = await tx.get(db.doc(`memberGlobalIds/${sha256(attendee.memberNumber!)}`));
      const member = link.exists ? await tx.get(db.doc(`members/${link.get("memberId")}`)) : null;
      if (!member?.exists || !isMemberInGoodStanding(member.get("status"))) {
        throw new WorkflowError("We could not confirm active IIA Uganda membership for that number. Check the number, choose a non-member ticket, or contact IIA Uganda.");
      }
      memberId = member.id;
    }

    const paid = ticket.priceUgx > 0;
    const year = kampalaYear(now);
    const counterRef = db.doc(`counters/invoices-${year}`);
    const counter = paid ? await tx.get(counterRef) : null;

    // All reads are done; writes follow.
    let invoiceNumber: string | null = null;
    let invoicePath: string | null = null;
    if (paid) {
      const sequence = Number(counter!.get("next") ?? 1);
      invoiceNumber = formatInvoiceNumber(year, sequence);
      const token = randomBytes(24).toString("base64url");
      invoicePath = `/invoices/${token}`;
      tx.set(counterRef, { next: sequence + 1, updatedAt: FieldValue.serverTimestamp() });
      const line: InvoiceLine = {
        description: `${event.title}: ${ticket.name} ticket for ${attendee.fullName}`,
        quantity: 1, unitPriceUgx: ticket.priceUgx, amountUgx: ticket.priceUgx,
      };
      tx.create(db.doc(`invoices/${invoiceNumber}`), {
        number: invoiceNumber, issuedAt: FieldValue.serverTimestamp(), status: "unpaid" satisfies InvoiceStatus, currency: "UGX",
        billTo: { name: attendee.fullName, organisation: invoiceOrganisation ? attendee.organisation : null, email: attendee.email },
        lines: [line], totalUgx: ticket.priceUgx,
        source: { type: "eventRegistration", eventSlug: slug, registrationId: registrationRef.id },
      });
      tx.create(db.doc(`invoiceAccess/${sha256(token)}`), { invoiceNumber });
    }

    // Every participant gets a ticket, paid or not: the desk sees the payment status at check-in.
    const ticketToken = randomBytes(24).toString("base64url");
    const ticketPath = `/tickets/${ticketToken}`;
    tx.create(db.doc(`ticketAccess/${sha256(ticketToken)}`), { eventSlug: slug, registrationId: registrationRef.id });

    const paymentStatus: PaymentStatus = paid ? "unpaid" : "notRequired";
    tx.create(registrationRef, {
      eventSlug: slug, eventTitle: event.title, ticket, attendee, memberId,
      payment: { status: paymentStatus, amountUgx: ticket.priceUgx }, invoiceNumber,
      search: searchKeys(attendee, invoiceNumber), checkedIn: false, checkIn: null,
      createdAt: FieldValue.serverTimestamp(),
    });
    tx.set(statsRef, { registered: registered + 1, updatedAt: FieldValue.serverTimestamp() }, { merge: true });

    const schedule = formatEventSchedule(event.startsAt, event.endsAt);
    queueMail(tx, db, {
      to: attendee.email, category: "event.registration",
      subject: `Registration received: ${event.title}`,
      text: [
        `Dear ${attendee.fullName},`, "",
        `Thank you for registering for ${event.title} (${schedule}).`,
        `Ticket: ${ticket.name} (${formatUgx(ticket.priceUgx)})`,
        ...(invoiceNumber ? ["", `Your invoice ${invoiceNumber} is available at ${siteUrl()}${invoicePath}`,
          "Your place is held. Please quote the invoice number when you pay."] : ["", "No payment is needed for this ticket."]),
        "", `Your ticket, with the QR code to show at check-in, is at ${siteUrl()}${ticketPath}`,
        "", "IIA Uganda",
      ].join("\n"),
    });
    const inbox = notificationsAddress();
    if (inbox) {
      queueMail(tx, db, {
        to: inbox, category: "event.registration.staff",
        subject: `New registration: ${event.title}`,
        text: `${attendee.fullName} (${attendee.organisation || "no organisation"}) registered with a ${ticket.name} ticket` +
          `${invoiceNumber ? `, invoice ${invoiceNumber} for ${formatUgx(ticket.priceUgx)}` : ""}. Registered: ${registered + 1}` +
          `${event.capacity !== null ? ` of ${event.capacity}` : ""}.`,
      });
    }

    return { eventTitle: event.title, ticketName: ticket.name, amountUgx: ticket.priceUgx, paymentStatus, invoiceNumber, invoicePath, ticketPath };
  });
}

/** Reads an invoice through its private link. Unknown or malformed tokens return null. */
export async function invoiceByToken(token: string): Promise<InvoiceView | null> {
  if (typeof token !== "string" || !tokenFormat.test(token)) return null;
  const db = database();
  const access = await db.doc(`invoiceAccess/${sha256(token)}`).get();
  if (!access.exists) return null;
  const invoice = await db.doc(`invoices/${access.get("invoiceNumber")}`).get();
  if (!invoice.exists) return null;
  const status = invoice.get("status") as InvoiceStatus;
  if (!Object.hasOwn(invoiceStatusLabels, status)) throw new Error("An invoice has an unknown status.");
  return {
    number: invoice.id,
    issuedAt: (adminDate(invoice.get("issuedAt")) ?? new Date()).toISOString(),
    status,
    billTo: invoice.get("billTo"),
    lines: invoice.get("lines"),
    totalUgx: Number(invoice.get("totalUgx")),
    issuer: issuer(),
  };
}

export interface RegistrationSummary {
  id: string;
  attendee: Attendee;
  ticketName: string;
  amountUgx: number;
  paymentStatus: PaymentStatus;
  invoiceNumber: string | null;
  memberVerified: boolean;
  registeredAt: string;
  checkedInAt: string | null;
}

function summarise(doc: DocumentSnapshot): RegistrationSummary {
  return {
    id: doc.id,
    attendee: doc.get("attendee"),
    ticketName: String(doc.get("ticket.name")),
    amountUgx: Number(doc.get("payment.amountUgx")),
    paymentStatus: doc.get("payment.status"),
    invoiceNumber: doc.get("invoiceNumber") ?? null,
    memberVerified: Boolean(doc.get("memberId")),
    registeredAt: (adminDate(doc.get("createdAt")) ?? new Date()).toISOString(),
    checkedInAt: adminDate(doc.get("checkIn.at"))?.toISOString() ?? null,
  };
}

/** Staff list of an event's registrations, newest first. */
export async function listRegistrations(token: string, slug: string, after?: string) {
  const { db, access } = await staffContext(token);
  requirePermission(readStaffRecord(await access.get()), "registrations.read", new Date(),
    "Your account cannot view event registrations.");
  const statsRef = db.doc(`eventRegistrations/${requireSlug(slug)}`);
  let query = statsRef.collection("entries").orderBy("createdAt", "desc").limit(pageSize + 1);
  if (after) {
    if (!/^[a-f0-9]{64}$/.test(after)) throw new WorkflowError("Invalid registrations page.");
    const cursor = await statsRef.collection("entries").doc(after).get();
    if (!cursor.exists) throw new WorkflowError("Invalid registrations page.");
    query = query.startAfter(cursor);
  }
  const [stats, page, event] = await Promise.all([statsRef.get(), query.get(), db.doc(`publicEvents/${slug}`).get()]);
  const items = page.docs.slice(0, pageSize).map(summarise);
  return {
    registered: Number(stats.get("registered") ?? 0),
    capacity: (event.get("capacity") ?? null) as number | null,
    items,
    next: page.size > pageSize ? items.at(-1)!.id : null,
  };
}

/** Published events with their registration counts, most recent first, for choosing a list. */
export async function registrationEvents(token: string) {
  const { db, access } = await staffContext(token);
  requirePermission(readStaffRecord(await access.get()), "registrations.read", new Date(),
    "Your account cannot view event registrations.");
  const events = await db.collection("publicEvents").orderBy("startsAt", "desc").limit(50).get();
  const stats = events.empty ? [] : await db.getAll(...events.docs.map(doc => db.doc(`eventRegistrations/${doc.id}`)));
  return events.docs.map((doc, index) => ({
    slug: doc.id,
    title: String(doc.get("title")),
    startsAt: (adminDate(doc.get("startsAt")) ?? new Date()).toISOString(),
    capacity: (doc.get("capacity") ?? null) as number | null,
    registered: Number(stats[index]?.get("registered") ?? 0),
  }));
}
