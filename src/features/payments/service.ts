import "server-only";
import { paidThroughAfter, subscriptionId, subscriptionYear } from "../subscriptions/model.ts";
import { createHash, randomBytes } from "node:crypto";
import { FieldValue, Timestamp, getFirestore, type DocumentSnapshot, type Firestore, type Transaction } from "firebase-admin/firestore";
import { adminApp } from "../../lib/firebase/admin.ts";
import { recordActivity } from "../../lib/staff/activity.ts";
import { staffContext, type StaffContext } from "../../lib/staff/context.ts";
import { WorkflowError } from "../../lib/staff/error.ts";
import { queueMail } from "../../lib/mail/outbox.ts";
import { siteUrl } from "../../lib/site-url.ts";
import { kampalaToday } from "../../lib/format/dates.ts";
import { activeRoles, permissionsOf, requirePermission, type Actor, type Permission } from "../access/model.ts";
import { readStaffRecord } from "../access/store.ts";
import { formatUgx } from "../events/event-time.ts";
import { incomeCategory } from "../dashboard/model.ts";
import { issuer, type InvoiceLine, type InvoiceStatus, type Issuer } from "../invoices/model.ts";
import { kampalaYear } from "../registrations/model.ts";
import {
  flagsFor, formatReceiptNumber, normaliseReference, paymentFlags, paymentMethods, requireIndependentDecision,
  validateInvoiceNumber, validatePayment, validateReason,
  type PaymentDecision, type PaymentFlag, type PaymentInput, type PaymentMethod,
} from "./model.ts";

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const adminDate = (value: unknown) => value instanceof Timestamp ? value.toDate() : null;
const iso = (value: unknown) => adminDate(value)?.toISOString() ?? null;
const idFormat = /^[A-Za-z0-9]{1,64}$/;
const tokenFormat = /^[A-Za-z0-9_-]{32}$/;

async function requireAny(ctx: StaffContext, needed: Permission[], message: string) {
  const granted = permissionsOf(readStaffRecord(await ctx.access.get()), new Date());
  if (!needed.some(p => granted.has(p))) throw new WorkflowError(message);
  return granted;
}

export interface PaymentSummary {
  id: string;
  invoiceNumber: string;
  method: PaymentMethod;
  reference: string;
  amountUgx: number;
  paidOn: string;
  notes: string;
  flags: PaymentFlag[];
  status: PaymentDecision;
  recordedBy: string;
  recordedByUid: string;
  recordedAt: string | null;
  decidedBy: string | null;
  decidedAt: string | null;
  rejectionReason: string | null;
  receiptNumber: string | null;
  billTo: string;
}

function summarise(doc: DocumentSnapshot): PaymentSummary {
  const actorName = (actor?: Actor | null) => actor ? actor.email ?? actor.uid : null;
  return {
    id: doc.id,
    invoiceNumber: doc.get("invoiceNumber"),
    method: doc.get("method"),
    reference: doc.get("reference"),
    amountUgx: Number(doc.get("amountUgx")),
    paidOn: doc.get("paidOn"),
    notes: doc.get("notes") ?? "",
    flags: doc.get("flags") ?? [],
    status: doc.get("status"),
    recordedBy: actorName(doc.get("recordedBy"))!,
    recordedByUid: doc.get("recordedBy.uid"),
    recordedAt: iso(doc.get("recordedAt")),
    decidedBy: actorName(doc.get("decidedBy")),
    decidedAt: iso(doc.get("decidedAt")),
    rejectionReason: doc.get("rejectionReason") ?? null,
    receiptNumber: doc.get("receiptNumber") ?? null,
    billTo: doc.get("billToName") ?? "",
  };
}

/** Invoice details for the record form, with any payments already recorded against it. */
export async function lookupInvoice(token: string, number: string) {
  const ctx = await staffContext(token);
  await requireAny(ctx, ["payments.record", "payments.approve"], "Your account cannot work with payments.");
  const invoiceNumber = validateInvoiceNumber(number);
  const [invoice, payments] = await Promise.all([
    ctx.db.doc(`invoices/${invoiceNumber}`).get(),
    ctx.db.collection("payments").where("invoiceNumber", "==", invoiceNumber).limit(20).get(),
  ]);
  if (!invoice.exists) throw new WorkflowError(`No invoice ${invoiceNumber} was found. Check the number with the payer.`);
  return {
    number: invoice.id,
    status: invoice.get("status") as InvoiceStatus,
    totalUgx: Number(invoice.get("totalUgx")),
    billTo: invoice.get("billTo") as { name: string; organisation: string | null; email: string },
    lines: invoice.get("lines") as InvoiceLine[],
    payments: payments.docs.map(summarise),
  };
}

/** Emails of staff whose administrator access is currently active. */
async function administratorEmails(tx: Transaction, db: Firestore): Promise<string[]> {
  const staff = await tx.get(db.collection("staffAccess").limit(200));
  const now = new Date();
  return staff.docs
    .map(doc => readStaffRecord(doc))
    .filter(record => record?.email && activeRoles(record, now).includes("administrator"))
    .map(record => record!.email!);
}

/**
 * Finance records money received against an invoice. Nothing is marked paid
 * until a second person approves. A reused transaction reference is refused;
 * other problems are recorded as flags and reported to administrators.
 */
export async function recordPayment(token: string, input: PaymentInput) {
  return recordPaymentAs(await staffContext(token), input);
}

/**
 * Records a payment for an already signed-in staff member, so a batch (such
 * as a reconciled statement) checks permission per payment without
 * verifying the sign-in again each time.
 */
export async function recordPaymentAs(ctx: StaffContext, input: PaymentInput) {
  const payment = validatePayment(input, kampalaToday());
  const { db } = ctx;
  const invoiceRef = db.doc(`invoices/${payment.invoiceNumber}`);
  const lockRef = db.doc(`paymentReferences/${sha256(payment.method + "\0" + normaliseReference(payment.reference))}`);
  const paymentRef = db.collection("payments").doc();

  return db.runTransaction(async tx => {
    requirePermission(readStaffRecord(await tx.get(ctx.access)), "payments.record", new Date(),
      "Finance officer access is required to record payments.");
    const invoice = await tx.get(invoiceRef);
    if (!invoice.exists) throw new WorkflowError(`No invoice ${payment.invoiceNumber} was found. Check the number with the payer.`);
    const lock = await tx.get(lockRef);
    if (lock.exists) {
      throw new WorkflowError(`This ${paymentMethods[payment.method]} reference has already been recorded against ${lock.get("invoiceNumber")}.`);
    }
    const existing = await tx.get(db.collection("payments").where("invoiceNumber", "==", payment.invoiceNumber).limit(20));
    const otherPending = existing.docs.some(doc => doc.get("status") === "pending");
    const flags = flagsFor({ status: invoice.get("status"), totalUgx: Number(invoice.get("totalUgx")) }, payment.amountUgx, otherPending);
    const admins = flags.length ? await administratorEmails(tx, db) : [];
    const billToName = String(invoice.get("billTo.organisation") || invoice.get("billTo.name"));

    tx.create(paymentRef, {
      ...payment, flags, status: "pending" satisfies PaymentDecision, billToName,
      recordedBy: ctx.actor, recordedAt: FieldValue.serverTimestamp(),
    });
    tx.create(lockRef, { paymentId: paymentRef.id, invoiceNumber: payment.invoiceNumber });
    recordActivity(tx, db, ctx.actor, {
      area: "payments", action: "payment.record", target: paymentRef.id,
      summary: `Recorded ${formatUgx(payment.amountUgx)} by ${paymentMethods[payment.method]} (${payment.reference}) against ${payment.invoiceNumber}` +
        (flags.length ? ` — flagged: ${flags.map(f => paymentFlags[f]).join("; ")}` : ""),
    });
    for (const to of admins) {
      queueMail(tx, db, {
        to, category: "payment.flagged",
        subject: `Payment needs attention: ${payment.invoiceNumber}`,
        text: [
          `${ctx.actor.email ?? ctx.actor.uid} recorded a payment that cannot be approved as it stands.`, "",
          `Invoice: ${payment.invoiceNumber} (${billToName}), total ${formatUgx(Number(invoice.get("totalUgx")))}`,
          `Received: ${formatUgx(payment.amountUgx)} by ${paymentMethods[payment.method]}, reference ${payment.reference}, on ${payment.paidOn}`,
          `Issues: ${flags.map(f => paymentFlags[f]).join("; ")}`, "",
          "Review it in the staff workspace under Payments.",
        ].join("\n"),
      });
    }
    return { id: paymentRef.id, flags };
  });
}

/** Payments awaiting a decision, and the most recent decisions. */
export async function listPayments(token: string) {
  const ctx = await staffContext(token);
  const granted = await requireAny(ctx, ["payments.record", "payments.approve"], "Your account cannot work with payments.");
  const [pending, decided] = await Promise.all([
    ctx.db.collection("payments").where("status", "==", "pending").limit(200).get(),
    ctx.db.collection("payments").orderBy("decidedAt", "desc").limit(20).get(),
  ]);
  return {
    canRecord: granted.has("payments.record"),
    canApprove: granted.has("payments.approve"),
    me: ctx.actor.uid,
    pending: pending.docs.map(summarise).sort((a, b) => (b.recordedAt ?? "").localeCompare(a.recordedAt ?? "")),
    decided: decided.docs.map(summarise),
  };
}

function requirePaymentId(id: unknown): string {
  if (typeof id !== "string" || !idFormat.test(id)) throw new WorkflowError("Choose a payment.");
  return id;
}

/**
 * The second person approves a payment: the invoice and registration become
 * paid, a receipt is issued and emailed. All in one transaction.
 */
export async function approvePayment(token: string, paymentId: string) {
  const ctx = await staffContext(token);
  const { db } = ctx;
  const paymentRef = db.doc(`payments/${requirePaymentId(paymentId)}`);

  return db.runTransaction(async tx => {
    const now = new Date();
    requirePermission(readStaffRecord(await tx.get(ctx.access)), "payments.approve", now,
      "Approval permission is required to confirm payments.");
    const payment = await tx.get(paymentRef);
    if (!payment.exists) throw new WorkflowError("This payment is unavailable.");
    requireIndependentDecision({ status: payment.get("status"), recordedBy: payment.get("recordedBy") }, ctx.actor.uid);
    const flags = payment.get("flags") as PaymentFlag[];
    if (flags.length) throw new WorkflowError(`This payment is flagged (${flags.map(f => paymentFlags[f]).join("; ")}). Reject it with a reason and resolve it with Finance.`);
    const invoiceRef = db.doc(`invoices/${payment.get("invoiceNumber")}`);
    const invoice = await tx.get(invoiceRef);
    if (!invoice.exists || invoice.get("status") !== "unpaid") throw new WorkflowError("The invoice is no longer awaiting payment. Reject this payment with a reason.");
    if (Number(invoice.get("totalUgx")) !== Number(payment.get("amountUgx"))) {
      throw new WorkflowError("The amount no longer matches the invoice. Reject this payment with a reason.");
    }
    const source = invoice.get("source") as {
      type: string; eventSlug?: string; registrationId?: string; applicationId?: string; memberId?: string; yearStart?: number;
    } | undefined;
    const registrationRef = source?.type === "eventRegistration"
      ? db.doc(`eventRegistrations/${source.eventSlug}/entries/${source.registrationId}`) : null;
    const registration = registrationRef ? await tx.get(registrationRef) : null;
    const applicationRef = source?.type === "membershipApplication"
      ? db.doc(`applications/${source.applicationId}`) : null;
    const application = applicationRef ? await tx.get(applicationRef) : null;
    // A subscription extends the member's paid-through date to the end of the year paid for.
    const memberRef = source?.type === "subscription" ? db.doc(`members/${source.memberId}`) : null;
    const member = memberRef ? await tx.get(memberRef) : null;
    const year = kampalaYear(now);
    const counterRef = db.doc(`counters/receipts-${year}`);
    const counter = await tx.get(counterRef);

    // Writes.
    const sequence = Number(counter.get("next") ?? 1);
    const receiptNumber = formatReceiptNumber(year, sequence);
    const receiptToken = randomBytes(24).toString("base64url");
    const category = incomeCategory(source);
    const billTo = invoice.get("billTo") as { name: string; organisation: string | null; email: string };
    tx.set(counterRef, { next: sequence + 1, updatedAt: FieldValue.serverTimestamp() });
    tx.create(db.doc(`receipts/${receiptNumber}`), {
      number: receiptNumber, issuedAt: FieldValue.serverTimestamp(), invoiceNumber: invoice.id, paymentId: payment.id,
      receivedFrom: billTo, memberNumber: registration?.get("attendee.memberNumber") ?? member?.get("globalId") ?? null,
      lines: invoice.get("lines"), amountUgx: Number(payment.get("amountUgx")),
      method: payment.get("method"), reference: payment.get("reference"), paidOn: payment.get("paidOn"),
      recordedBy: payment.get("recordedBy"), confirmedBy: ctx.actor, category,
    });
    tx.create(db.doc(`receiptAccess/${sha256(receiptToken)}`), { receiptNumber });
    // Daily income totals for the staff overview, counted on the day the payment is approved.
    const amountUgx = Number(payment.get("amountUgx"));
    const day = kampalaToday(now);
    tx.set(db.doc(`incomeDays/${day}`), {
      date: day, totalUgx: FieldValue.increment(amountUgx), count: FieldValue.increment(1),
      byCategory: { [category]: FieldValue.increment(amountUgx) },
      byMethod: { [payment.get("method")]: FieldValue.increment(amountUgx) },
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    tx.update(paymentRef, { status: "approved", decidedBy: ctx.actor, decidedAt: FieldValue.serverTimestamp(), receiptNumber });
    tx.update(invoiceRef, { status: "paid", paidAt: FieldValue.serverTimestamp(), paymentId: payment.id, receiptNumber });
    if (registration?.exists) tx.update(registrationRef!, { "payment.status": "paid", receiptNumber });
    if (application?.exists) tx.update(applicationRef!, { "payment.status": "paid", receiptNumber });
    let renewed = "";
    if (member?.exists && source?.type === "subscription") {
      const paidYear = subscriptionYear(source);
      const status = member.get("status");
      const paidThrough = paidThroughAfter(member.get("paidThrough") || null, paidYear);
      // Suspended and cancelled members stay as they are: the Membership office reinstates them.
      tx.update(memberRef!, {
        paidThrough, ...(status === "expired" ? { status: "active" } : {}), updatedAt: FieldValue.serverTimestamp(),
      });
      tx.set(db.doc(`subscriptions/${subscriptionId(member.id, paidYear.start)}`), {
        status: "paid", receiptNumber, paidAt: FieldValue.serverTimestamp(),
      }, { merge: true });
      renewed = `; ${member.get("name")} is paid through ${paidThrough}`;
    }
    recordActivity(tx, db, ctx.actor, {
      area: "payments", action: "payment.approve", target: payment.id,
      summary: `Approved ${formatUgx(Number(payment.get("amountUgx")))} for ${invoice.id} and issued receipt ${receiptNumber}${renewed}`,
    });
    queueMail(tx, db, {
      to: billTo.email, category: "payment.receipt",
      subject: `Payment received: ${invoice.id}`,
      text: [
        `Dear ${billTo.name},`, "",
        `We have received your payment of ${formatUgx(Number(payment.get("amountUgx")))} for invoice ${invoice.id}.`,
        `Your receipt ${receiptNumber} is available at ${siteUrl()}/receipts/${receiptToken}`, "",
        "IIA Uganda",
      ].join("\n"),
    });
    return { receiptNumber };
  });
}

export async function rejectPayment(token: string, paymentId: string, reason: string) {
  const ctx = await staffContext(token);
  const { db } = ctx;
  const paymentRef = db.doc(`payments/${requirePaymentId(paymentId)}`);
  const why = validateReason(reason);
  await db.runTransaction(async tx => {
    requirePermission(readStaffRecord(await tx.get(ctx.access)), "payments.approve", new Date(),
      "Approval permission is required to reject payments.");
    const payment = await tx.get(paymentRef);
    if (!payment.exists) throw new WorkflowError("This payment is unavailable.");
    requireIndependentDecision({ status: payment.get("status"), recordedBy: payment.get("recordedBy") }, ctx.actor.uid);
    const lockRef = db.doc(`paymentReferences/${sha256(payment.get("method") + "\0" + normaliseReference(payment.get("reference")))}`);
    tx.update(paymentRef, { status: "rejected", decidedBy: ctx.actor, decidedAt: FieldValue.serverTimestamp(), rejectionReason: why });
    // Free the reference so a corrected entry can be recorded.
    tx.delete(lockRef);
    recordActivity(tx, db, ctx.actor, {
      area: "payments", action: "payment.reject", target: payment.id,
      summary: `Rejected ${formatUgx(Number(payment.get("amountUgx")))} (${payment.get("reference")}) for ${payment.get("invoiceNumber")}: ${why}`,
    });
  });
}

export interface ReceiptView {
  number: string;
  issuedAt: string;
  invoiceNumber: string;
  receivedFrom: { name: string; organisation: string | null; email: string };
  memberNumber: string | null;
  lines: InvoiceLine[];
  amountUgx: number;
  method: PaymentMethod;
  reference: string;
  paidOn: string;
  confirmedBy: string;
  issuer: Issuer;
}

export async function receiptByToken(token: string): Promise<ReceiptView | null> {
  if (typeof token !== "string" || !tokenFormat.test(token)) return null;
  const db = getFirestore(adminApp());
  const access = await db.doc(`receiptAccess/${sha256(token)}`).get();
  if (!access.exists) return null;
  const receipt = await db.doc(`receipts/${access.get("receiptNumber")}`).get();
  if (!receipt.exists) return null;
  const confirmedBy = receipt.get("confirmedBy") as Actor;
  return {
    number: receipt.id,
    issuedAt: iso(receipt.get("issuedAt")) ?? new Date().toISOString(),
    invoiceNumber: receipt.get("invoiceNumber"),
    receivedFrom: receipt.get("receivedFrom"),
    memberNumber: receipt.get("memberNumber") ?? null,
    lines: receipt.get("lines"),
    amountUgx: Number(receipt.get("amountUgx")),
    method: receipt.get("method"),
    reference: receipt.get("reference"),
    paidOn: receipt.get("paidOn"),
    confirmedBy: confirmedBy.email ?? confirmedBy.uid,
    issuer: issuer(),
  };
}
