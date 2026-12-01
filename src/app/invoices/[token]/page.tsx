import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { formatUgx } from "@/features/events/event-time";
import { invoiceStatusLabels } from "@/features/invoices/model";
import { invoiceByToken } from "@/features/registrations/service";
import { formatKampalaDate } from "@/lib/format/dates";
import { PrintButton } from "./print-button";

export const dynamic = "force-dynamic";
// Private link: keep it out of search engines and referrer headers.
export const metadata: Metadata = { title: "Invoice", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default async function InvoicePage({ params }: PageProps<"/invoices/[token]">) {
  const invoice = await invoiceByToken((await params).token);
  if (!invoice) notFound();
  const { issuer, billTo } = invoice;

  return (
    <article className="rounded-lg border border-stone-300 bg-white p-6 sm:p-10 print:border-0 print:p-0">
      <header className="flex flex-wrap items-start justify-between gap-6 border-b border-stone-300 pb-6">
        <div>
          <p className="text-xl font-semibold text-teal-950">{issuer.name}</p>
          {issuer.details.map(line => <p key={line} className="text-sm text-slate-700">{line}</p>)}
        </div>
        <div className="sm:text-right">
          <h1 className="text-3xl font-semibold tracking-tight">Invoice</h1>
          <p className="mt-1 font-mono">{invoice.number}</p>
          <p className="text-sm text-slate-700">Issued {formatKampalaDate(invoice.issuedAt)}</p>
          <p className={`mt-2 inline-block rounded px-2 py-0.5 text-sm font-semibold ${invoice.status === "paid" ? "bg-teal-100 text-teal-900" : "bg-amber-100 text-amber-900"}`}>
            {invoiceStatusLabels[invoice.status]}</p>
        </div>
      </header>

      <section className="mt-6" aria-labelledby="bill-to">
        <h2 id="bill-to" className="text-sm font-semibold uppercase tracking-wide text-slate-600">Bill to</h2>
        <p className="mt-1 break-words">{billTo.organisation && <>{billTo.organisation}<br />Attention: </>}{billTo.name}<br />{billTo.email}</p>
      </section>

      <table className="mt-8 w-full border-collapse text-left">
        <thead><tr className="border-b border-stone-400 text-sm text-slate-600">
          <th scope="col" className="py-2 pr-4 font-semibold">Description</th>
          <th scope="col" className="hidden py-2 pr-4 text-right font-semibold sm:table-cell">Qty</th>
          <th scope="col" className="hidden py-2 pr-4 text-right font-semibold sm:table-cell">Unit price</th>
          <th scope="col" className="py-2 text-right font-semibold">Amount</th>
        </tr></thead>
        <tbody>{invoice.lines.map((line, index) => (
          <tr key={index} className="border-b border-stone-200 align-top">
            <td className="break-words py-3 pr-4">{line.description}
              {line.quantity > 1 && <span className="block text-sm text-slate-600 sm:hidden">{line.quantity} × {formatUgx(line.unitPriceUgx)}</span>}</td>
            <td className="hidden py-3 pr-4 text-right tabular-nums sm:table-cell">{line.quantity}</td>
            <td className="hidden py-3 pr-4 text-right tabular-nums sm:table-cell">{formatUgx(line.unitPriceUgx)}</td>
            <td className="whitespace-nowrap py-3 text-right tabular-nums">{formatUgx(line.amountUgx)}</td>
          </tr>))}</tbody>
      </table>
      <p className="mt-4 flex items-baseline justify-end gap-4">
        <span className="font-semibold">Total due</span>
        <span className="text-lg font-semibold tabular-nums">{formatUgx(invoice.totalUgx)}</span>
      </p>

      <section className="mt-8 rounded-lg bg-stone-100 p-4 print:bg-transparent print:p-0" aria-labelledby="how-to-pay">
        <h2 id="how-to-pay" className="font-semibold">How to pay</h2>
        <p className="mt-1 whitespace-pre-line">{issuer.paymentInstructions}</p>
        <p className="mt-2">Reference: <strong className="font-mono">{invoice.number}</strong></p>
      </section>
      <PrintButton />
    </article>
  );
}
