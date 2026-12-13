export type InvoiceStatus = "unpaid" | "paid" | "cancelled";
export const invoiceStatusLabels: Record<InvoiceStatus, string> = { unpaid: "Unpaid", paid: "Paid", cancelled: "Cancelled" };

export interface InvoiceLine {
  description: string;
  quantity: number;
  unitPriceUgx: number;
  amountUgx: number;
}

export interface InvoiceView {
  number: string;
  issuedAt: string;
  status: InvoiceStatus;
  billTo: { name: string; organisation: string | null; email: string };
  lines: InvoiceLine[];
  totalUgx: number;
  issuer: Issuer;
}

export interface Issuer {
  name: string;
  /** Postal address and TIN lines, if configured (questionnaire §2.16 is still open). */
  details: string[];
  paymentInstructions: string;
}

/** Issuer details come from configuration until Finance confirms the receipt and invoice format. */
export function issuer(env: Record<string, string | undefined> = process.env): Issuer {
  const lines = (value?: string) => (value ?? "").split("|").map(line => line.trim()).filter(Boolean);
  return {
    name: "Institute of Internal Auditors Uganda",
    details: lines(env.IIA_INVOICE_DETAILS),
    paymentInstructions: env.IIA_PAYMENT_INSTRUCTIONS?.trim() ||
      "IIA Uganda Finance will confirm how to pay. Quote the invoice number with your payment.",
  };
}
