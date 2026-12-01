import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DocumentHeader, LinesTable, Party } from "@/features/invoices/document-parts";
import { paymentMethods } from "@/features/payments/model";
import { receiptByToken } from "@/features/payments/service";
import { formatKampalaDate } from "@/lib/format/dates";
import { PrintButton } from "@/lib/ui/print-button";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Receipt", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default async function ReceiptPage({ params }: PageProps<"/receipts/[token]">) {
  const receipt = await receiptByToken((await params).token);
  if (!receipt) notFound();

  return (
    <article className="rounded-lg border border-stone-300 bg-white p-6 sm:p-10 print:border-0 print:p-0">
      <DocumentHeader issuer={receipt.issuer} title="Official receipt" number={receipt.number}
        issued={`Issued ${formatKampalaDate(receipt.issuedAt)}`} badge={{ text: "Paid", tone: "paid" }} />
      <Party heading="Received from" party={receipt.receivedFrom} />
      <LinesTable lines={receipt.lines} totalLabel="Amount received" totalUgx={receipt.amountUgx} />
      <dl className="mt-8 grid gap-x-8 gap-y-3 border-t border-stone-300 pt-6 sm:grid-cols-2">
        {([
          ["Invoice", receipt.invoiceNumber, true],
          ["Payment method", paymentMethods[receipt.method], false],
          ["Transaction reference", receipt.reference, true],
          ["Date received", formatKampalaDate(receipt.paidOn + "T12:00:00+03:00"), false],
          ...(receipt.memberNumber ? [["IIA membership number", receipt.memberNumber, true] as const] : []),
          ["Confirmed by", receipt.confirmedBy, false],
        ] as const).map(([label, value, code]) => <div key={label}>
          <dt className="text-sm font-semibold text-slate-600">{label}</dt>
          <dd className={`break-words ${code ? "font-mono" : ""}`}>{value}</dd>
        </div>)}
      </dl>
      <PrintButton />
    </article>
  );
}
