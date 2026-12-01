import "server-only";
import { Timestamp, type DocumentSnapshot, type Firestore } from "firebase-admin/firestore";
import { recordActivity } from "../../lib/staff/activity.ts";
import { staffContext } from "../../lib/staff/context.ts";
import { WorkflowError } from "../../lib/staff/error.ts";
import { permissionsOf } from "../access/model.ts";
import { readStaffRecord } from "../access/store.ts";
import { parsePublicEvent, slugFormat } from "../events/public-event-record.ts";
import { paymentLabels, attendanceLabels } from "../registrations/model.ts";
import {
  attendeeColumns, buildEventReport, sheetDateTime, toCsv, type EventReport, type ReportEntry, type ReportReceipt,
} from "./model.ts";

const adminDate = (value: unknown) => value instanceof Timestamp ? value.toDate() : null;
/** Larger than any IIA Uganda event; a report past this would need a different design. */
const maxEntries = 10_000;

function requireSlug(slug: unknown): string {
  if (typeof slug !== "string" || slug.length > 100 || !slugFormat.test(slug)) throw new WorkflowError("Choose an event.");
  return slug;
}

async function reportAccess(token: string) {
  const ctx = await staffContext(token);
  const granted = permissionsOf(readStaffRecord(await ctx.access.get()), new Date());
  if (!granted.has("registrations.read")) throw new WorkflowError("Your account cannot view event reports.");
  return { ctx, canSeeFinance: granted.has("finance.read") };
}

function readEntry(doc: DocumentSnapshot): ReportEntry {
  const checkedIn = doc.get("checkedIn") === true;
  return {
    fullName: String(doc.get("attendee.fullName")),
    certificateName: String(doc.get("attendee.certificateName") ?? ""),
    email: String(doc.get("attendee.email")),
    phone: String(doc.get("attendee.phone") ?? ""),
    organisation: String(doc.get("attendee.organisation") ?? ""),
    jobTitle: String(doc.get("attendee.jobTitle") ?? ""),
    memberNumber: doc.get("attendee.memberNumber") ?? null,
    memberVerified: Boolean(doc.get("memberId")),
    ticketName: String(doc.get("ticket.name")),
    priceUgx: Number(doc.get("payment.amountUgx") ?? 0),
    attendance: doc.get("attendee.attendance"),
    paymentStatus: doc.get("payment.status"),
    invoiceNumber: doc.get("invoiceNumber") ?? null,
    receiptNumber: doc.get("receiptNumber") ?? null,
    registeredAt: adminDate(doc.get("createdAt")),
    checkedInAt: checkedIn ? adminDate(doc.get("checkIn.at")) ?? new Date(0) : null,
    checkInDesk: checkedIn ? doc.get("checkIn.desk") ?? null : null,
    admittedUnpaid: checkedIn && doc.get("checkIn.admittedUnpaid") === true,
  };
}

async function loadEvent(db: Firestore, slug: string) {
  const [event, entries] = await Promise.all([
    db.doc(`publicEvents/${slug}`).get(),
    db.collection(`eventRegistrations/${slug}/entries`).orderBy("createdAt").limit(maxEntries + 1).get(),
  ]);
  if (!event.exists) throw new WorkflowError("This event is unavailable.");
  if (entries.size > maxEntries) throw new WorkflowError("This event has too many registrations for an on-screen report.");
  return { event: parsePublicEvent(slug, event.data()!, adminDate), entries: entries.docs.map(readEntry) };
}

/** Receipts issued for this event's invoices, read in batches. */
async function loadReceipts(db: Firestore, entries: ReportEntry[]): Promise<ReportReceipt[]> {
  const refs = entries.flatMap(e => e.receiptNumber ? [db.doc(`receipts/${e.receiptNumber}`)] : []);
  const receipts: ReportReceipt[] = [];
  for (let i = 0; i < refs.length; i += 300) {
    for (const doc of await db.getAll(...refs.slice(i, i + 300))) {
      if (doc.exists) receipts.push({ method: doc.get("method"), amountUgx: Number(doc.get("amountUgx")) });
    }
  }
  return receipts;
}

export interface EventReportView {
  event: { slug: string; title: string; startsAt: string; endsAt: string; capacity: number | null };
  generatedAt: string;
  report: EventReport;
}

/** Totals for one event. Income figures are included only for Finance and Management. */
export async function eventReport(token: string, slug: string): Promise<EventReportView> {
  const { ctx, canSeeFinance } = await reportAccess(token);
  const { event, entries } = await loadEvent(ctx.db, requireSlug(slug));
  const receipts = canSeeFinance ? await loadReceipts(ctx.db, entries) : [];
  const now = new Date();
  return {
    event: { slug, title: event.title, startsAt: event.startsAt.toISOString(), endsAt: event.endsAt.toISOString(), capacity: event.capacity },
    generatedAt: now.toISOString(),
    report: buildEventReport(entries, receipts, event, now, canSeeFinance),
  };
}

/**
 * The attendee list as CSV for Excel. Exporting personal data is recorded in
 * the activity log with who did it and when.
 */
export async function attendeeListCsv(token: string, slug: string) {
  const { ctx } = await reportAccess(token);
  const { event, entries } = await loadEvent(ctx.db, requireSlug(slug));
  const rows = entries.map(e => [
    e.fullName, e.certificateName, e.email, e.phone, e.organisation, e.jobTitle, e.memberNumber, e.memberVerified,
    e.ticketName, e.priceUgx, attendanceLabels[e.attendance], paymentLabels[e.paymentStatus], e.invoiceNumber, e.receiptNumber,
    sheetDateTime(e.registeredAt), sheetDateTime(e.checkedInAt), e.checkInDesk,
  ]);
  await ctx.db.runTransaction(async tx => recordActivity(tx, ctx.db, ctx.actor, {
    area: "events", action: "report.export", target: slug,
    summary: `Downloaded the attendee list for ${event.title} (${entries.length} ${entries.length === 1 ? "person" : "people"})`,
  }));
  return { filename: `${slug}-attendees.csv`, csv: toCsv([[...attendeeColumns], ...rows]) };
}
