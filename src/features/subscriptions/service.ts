import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { FieldValue, getFirestore, type DocumentSnapshot } from "firebase-admin/firestore";
import { adminApp } from "../../lib/firebase/admin.ts";
import { kampalaToday } from "../../lib/format/dates.ts";
import { queueMail } from "../../lib/mail/outbox.ts";
import { siteUrl } from "../../lib/site-url.ts";
import { recordActivity } from "../../lib/staff/activity.ts";
import { WorkflowError } from "../../lib/staff/error.ts";
import { formatUgx } from "../events/event-time.ts";
import type { InvoiceLine, InvoiceStatus } from "../invoices/model.ts";
import type { MemberStatus } from "../members/model.ts";
import { findMember, memberIdentity } from "../portal/service.ts";
import { formatInvoiceNumber, kampalaYear } from "../registrations/model.ts";
import { renewalOffer, subscriptionId, type RenewalOffer } from "./model.ts";

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

export interface RenewalView {
  offer: RenewalOffer;
  /** The invoice already issued for the offered year, if any. */
  invoice: { number: string; status: InvoiceStatus; totalUgx: number } | null;
}

async function signedInMember(token: string) {
  const email = await memberIdentity(token);
  const db = getFirestore(adminApp());
  const member = await findMember(db, email);
  if (!member) throw new WorkflowError("No member record matches your email address.");
  return { db, email, member };
}

const memberState = (member: DocumentSnapshot) => ({
  status: member.get("status") as MemberStatus, paidThrough: (member.get("paidThrough") as string | null) || null,
});

/** What the signed-in member can pay for now, and any invoice already issued for it. */
export async function myRenewal(token: string): Promise<RenewalView> {
  const { db, member } = await signedInMember(token);
  const offer = renewalOffer(memberState(member), kampalaToday());
  if (offer.kind !== "due") return { offer, invoice: null };
  const subscription = await db.doc(`subscriptions/${subscriptionId(member.id, offer.year.start)}`).get();
  const invoiceNumber = subscription.get("invoiceNumber") as string | undefined;
  const invoice = invoiceNumber ? await db.doc(`invoices/${invoiceNumber}`).get() : null;
  return {
    offer,
    invoice: invoice?.exists
      ? { number: invoice.id, status: invoice.get("status"), totalUgx: Number(invoice.get("totalUgx")) }
      : null,
  };
}

/**
 * Issues the member's subscription invoice for the offered year, or reopens
 * the one already issued, and returns a fresh private link to it. One invoice
 * per member per year: asking twice never bills twice.
 */
export async function startRenewal(token: string): Promise<{ invoiceNumber: string; invoicePath: string; created: boolean }> {
  const { db, email, member } = await signedInMember(token);
  const now = new Date();
  const linkToken = randomBytes(24).toString("base64url");
  const invoicePath = `/invoices/${linkToken}`;

  return db.runTransaction(async tx => {
    const current = await tx.get(member.ref);
    const offer = renewalOffer(memberState(current), kampalaToday(now));
    if (offer.kind === "contact") throw new WorkflowError(offer.reason);
    if (offer.kind === "paid") throw new WorkflowError("Your membership is already paid for this year.");
    const subscriptionRef = db.doc(`subscriptions/${subscriptionId(member.id, offer.year.start)}`);
    const subscription = await tx.get(subscriptionRef);
    const existing = subscription.get("invoiceNumber") as string | undefined;
    if (existing) {
      const invoice = await tx.get(db.doc(`invoices/${existing}`));
      if (invoice.get("status") === "unpaid") {
        tx.create(db.doc(`invoiceAccess/${sha256(linkToken)}`), { invoiceNumber: existing, issuedVia: "portal", issuedAt: FieldValue.serverTimestamp() });
        return { invoiceNumber: existing, invoicePath, created: false };
      }
      if (invoice.get("status") === "paid") throw new WorkflowError(`Your ${offer.year.label} subscription is paid. It will show here once Finance has confirmed it.`);
      // A cancelled invoice is replaced below.
    }
    const year = kampalaYear(now);
    const counterRef = db.doc(`counters/invoices-${year}`);
    const counter = await tx.get(counterRef);

    // Reads are done; writes follow.
    const sequence = Number(counter.get("next") ?? 1);
    const invoiceNumber = formatInvoiceNumber(year, sequence);
    const name = String(current.get("name") ?? "");
    const organisation = String(current.get("organisation") ?? "") || null;
    const lines: InvoiceLine[] = offer.lines.map(l => ({ description: l.description, quantity: 1, unitPriceUgx: l.amountUgx, amountUgx: l.amountUgx }));
    tx.set(counterRef, { next: sequence + 1, updatedAt: FieldValue.serverTimestamp() });
    tx.create(db.doc(`invoices/${invoiceNumber}`), {
      number: invoiceNumber, issuedAt: FieldValue.serverTimestamp(), status: "unpaid" satisfies InvoiceStatus, currency: "UGX",
      billTo: { name, organisation, email }, lines, totalUgx: offer.totalUgx,
      source: { type: "subscription", memberId: member.id, yearStart: offer.year.start, reactivation: offer.reactivation },
    });
    tx.create(db.doc(`invoiceAccess/${sha256(linkToken)}`), { invoiceNumber, issuedVia: "portal", issuedAt: FieldValue.serverTimestamp() });
    tx.set(subscriptionRef, {
      memberId: member.id, yearStart: offer.year.start, invoiceNumber, totalUgx: offer.totalUgx, reactivation: offer.reactivation,
      status: "unpaid", issuedAt: FieldValue.serverTimestamp(),
    });
    recordActivity(tx, db, { uid: `member:${member.id}`, email }, {
      area: "members", action: "subscription.invoice", target: member.id,
      summary: `${name} requested invoice ${invoiceNumber} for the ${offer.year.label} subscription (${formatUgx(offer.totalUgx)})`,
    });
    queueMail(tx, db, {
      to: email, category: "subscription.invoice", subject: `Your ${offer.year.label} subscription invoice ${invoiceNumber}`,
      text: [
        `Dear ${name},`, "",
        `Your IIA Uganda subscription invoice ${invoiceNumber} for ${offer.year.label} (${formatUgx(offer.totalUgx)}) is at ${siteUrl()}${invoicePath}`,
        "Please quote the invoice number when you pay. Your membership is renewed once Finance confirms the payment.", "",
        "IIA Uganda",
      ].join("\n"),
    });
    return { invoiceNumber, invoicePath, created: true };
  });
}
