import { WorkflowError } from "../../lib/staff/error.ts";

export const paymentMethods = {
  mtn: "MTN Mobile Money",
  airtel: "Airtel Money",
  bank: "Bank transfer or deposit",
  cash: "Cash",
  card: "Card",
} as const;
export type PaymentMethod = keyof typeof paymentMethods;

export type PaymentDecision = "pending" | "approved" | "rejected";
export const decisionLabels: Record<PaymentDecision, string> = {
  pending: "Awaiting approval", approved: "Approved", rejected: "Rejected",
};

/**
 * Reasons a recorded payment cannot be approved as it stands. IIA Uganda asked
 * for the administrator to be told about these (questionnaire §2.14); how to
 * settle them (refund, partial payment) is still to be agreed.
 */
export const paymentFlags = {
  amountDiffers: "Amount differs from the invoice total",
  invoicePaid: "Invoice is already paid",
  invoiceCancelled: "Invoice is cancelled",
  otherPending: "Another payment for this invoice is awaiting approval",
} as const;
export type PaymentFlag = keyof typeof paymentFlags;

export interface PaymentInput {
  invoiceNumber: string;
  method: PaymentMethod;
  /** Transaction ID, bank reference or cash receipt book number. */
  reference: string;
  amountUgx: number;
  /** Date the money was received, Kampala calendar date YYYY-MM-DD. */
  paidOn: string;
  notes: string;
}

export const paymentLimits = { reference: 80, notes: 500, reason: 500, maxAmountUgx: 1_000_000_000 } as const;

export function validateInvoiceNumber(value: unknown): string {
  const number = typeof value === "string" ? value.trim().toUpperCase() : "";
  if (!/^INV-\d{4}-\d{6}$/.test(number)) throw new WorkflowError("Enter an invoice number such as INV-2027-000042.");
  return number;
}

/** References are compared without case or spaces, so "ab 12" and "AB12" are the same transaction. */
export function normaliseReference(value: string): string {
  return value.replace(/\s+/g, "").toUpperCase();
}

export function validatePayment(input: Partial<PaymentInput> | undefined, today: string): PaymentInput {
  if (!input || typeof input !== "object") throw new WorkflowError("Enter the payment details.");
  const invoiceNumber = validateInvoiceNumber(input.invoiceNumber);
  if (!Object.hasOwn(paymentMethods, input.method as string)) throw new WorkflowError("Choose how the payment was made.");
  const reference = typeof input.reference === "string" ? input.reference.trim() : "";
  if (!reference || reference.length > paymentLimits.reference || !/^[A-Za-z0-9 ./_-]+$/.test(reference)) {
    throw new WorkflowError("Enter the transaction reference using letters, digits, spaces, dots, slashes or hyphens.");
  }
  const amountUgx = input.amountUgx;
  if (!Number.isInteger(amountUgx) || amountUgx! < 1 || amountUgx! > paymentLimits.maxAmountUgx) {
    throw new WorkflowError("Enter the amount received in whole shillings.");
  }
  const paidOn = typeof input.paidOn === "string" ? input.paidOn : "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(paidOn) || new Date(paidOn + "T00:00:00Z").toISOString().slice(0, 10) !== paidOn) {
    throw new WorkflowError("Enter the date the payment was received.");
  }
  if (paidOn > today) throw new WorkflowError("The payment date cannot be in the future.");
  const notes = typeof input.notes === "string" ? input.notes.trim() : "";
  if (notes.length > paymentLimits.notes) throw new WorkflowError(`Keep notes to ${paymentLimits.notes} characters.`);
  return { invoiceNumber, method: input.method as PaymentMethod, reference, amountUgx: amountUgx!, paidOn, notes };
}

export function flagsFor(invoice: { status: string; totalUgx: number }, amountUgx: number, otherPending: boolean): PaymentFlag[] {
  const flags: PaymentFlag[] = [];
  if (invoice.status === "paid") flags.push("invoicePaid");
  if (invoice.status === "cancelled") flags.push("invoiceCancelled");
  if (amountUgx !== invoice.totalUgx) flags.push("amountDiffers");
  if (otherPending) flags.push("otherPending");
  return flags;
}

/**
 * Second-person approval (questionnaire §1.3): the person who recorded an
 * item may not approve or reject it, and a decision is final.
 */
export function requireIndependentDecision(payment: { status: PaymentDecision; recordedBy: { uid: string } }, checkerUid: string) {
  if (payment.status !== "pending") throw new WorkflowError("This payment has already been decided.");
  if (payment.recordedBy.uid === checkerUid) {
    throw new WorkflowError("A different person must approve or reject a payment you recorded.");
  }
}

export function validateReason(value: unknown): string {
  const reason = typeof value === "string" ? value.trim() : "";
  if (!reason || reason.length > paymentLimits.reason) throw new WorkflowError(`Give a reason (up to ${paymentLimits.reason} characters).`);
  return reason;
}

export function formatReceiptNumber(year: number, sequence: number): string {
  if (!Number.isInteger(sequence) || sequence < 1 || sequence > 999_999) throw new Error("Receipt sequence out of range.");
  return `RCT-${year}-${String(sequence).padStart(6, "0")}`;
}
