import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DocumentHeader, LinesTable, Party } from "@/features/invoices/document-parts";
import { invoiceStatusLabels } from "@/features/invoices/model";
import { invoiceByToken } from "@/features/registrations/service";
import { formatKampalaDate } from "@/lib/format/dates";
import { PrintButton } from "@/lib/ui/print-button";

export const dynamic = "force-dynamic";
// Private link: keep it out of search engines and referrer headers.
export const metadata: Metadata = { title: "Invoice", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default async function InvoicePage({ params }: PageProps<"/invoices/[token]">) {
  const invoice = await invoiceByToken((await params).token);
  if (!invoice) notFound();
  const paid = invoice.status === "paid";

  return (
    <article className="rounded-lg border border-stone-300 bg-white p-6 sm:p-10 print:border-0 print:p-0">
      <DocumentHeader issuer={invoice.issuer} title="Invoice" number={invoice.number}
        issued={`Issued ${formatKampalaDate(invoice.issuedAt)}`}
        badge={{ text: invoiceStatusLabels[invoice.status], tone: paid ? "paid" : "due" }} />
      <Party heading="Bill to" party={invoice.billTo} />
      <LinesTable lines={invoice.lines} totalLabel={paid ? "Total paid" : "Total due"} totalUgx={invoice.totalUgx} />
      {paid
        ? <p className="mt-8 rounded-lg bg-teal-50 p-4 print:bg-transparent print:p-0">This invoice has been paid. Your receipt was sent by email.</p>
        : <section className="mt-8 rounded-lg bg-stone-100 p-4 print:bg-transparent print:p-0" aria-labelledby="how-to-pay">
          <h2 id="how-to-pay" className="font-semibold">How to pay</h2>
          <p className="mt-1 whitespace-pre-line">{invoice.issuer.paymentInstructions}</p>
          <p className="mt-2">Reference: <strong className="font-mono">{invoice.number}</strong></p>
        </section>}
      <PrintButton />
    </article>
  );
}
