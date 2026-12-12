import { formatUgx } from "../events/event-time";
import type { InvoiceLine, Issuer } from "./model";

/** Issuer block and document title shared by invoices and receipts. */
export function DocumentHeader({ issuer, title, number, issued, badge }: {
  issuer: Issuer; title: string; number: string; issued: string; badge: { text: string; tone: "paid" | "due" };
}) {
  return (
    <header className="flex flex-wrap items-start justify-between gap-6 border-b border-slate-300 pb-6">
      <div>
        <p className="text-xl font-semibold text-brand-950">{issuer.name}</p>
        {issuer.details.map(line => <p key={line} className="text-sm text-slate-700">{line}</p>)}
      </div>
      <div className="sm:text-right">
        <h1 className="text-3xl font-semibold tracking-tight">{title}</h1>
        <p className="mt-1 font-mono">{number}</p>
        <p className="text-sm text-slate-700">{issued}</p>
        <p className={`mt-2 inline-block rounded px-2 py-0.5 text-sm font-semibold ${badge.tone === "paid" ? "bg-brand-100 text-brand-900" : "bg-amber-100 text-amber-900"}`}>
          {badge.text}</p>
      </div>
    </header>
  );
}

export function Party({ heading, party }: { heading: string; party: { name: string; organisation: string | null; email: string } }) {
  return (
    <section className="mt-6" aria-label={heading}>
      <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-600">{heading}</h2>
      <p className="mt-1 break-words">{party.organisation && <>{party.organisation}<br />Attention: </>}{party.name}<br />{party.email}</p>
    </section>
  );
}

/** Line items with a total line kept outside the table, so it stays visible on narrow screens. */
export function LinesTable({ lines, totalLabel, totalUgx }: { lines: InvoiceLine[]; totalLabel: string; totalUgx: number }) {
  return <>
    <table className="mt-8 w-full border-collapse text-left">
      <thead><tr className="border-b border-slate-400 text-sm text-slate-600">
        <th scope="col" className="py-2 pr-4 font-semibold">Description</th>
        <th scope="col" className="hidden py-2 pr-4 text-right font-semibold sm:table-cell">Qty</th>
        <th scope="col" className="hidden py-2 pr-4 text-right font-semibold sm:table-cell">Unit price</th>
        <th scope="col" className="py-2 text-right font-semibold">Amount</th>
      </tr></thead>
      <tbody>{lines.map((line, index) => (
        <tr key={index} className="border-b border-slate-200 align-top">
          <td className="break-words py-3 pr-4">{line.description}
            {line.quantity > 1 && <span className="block text-sm text-slate-600 sm:hidden">{line.quantity} × {formatUgx(line.unitPriceUgx)}</span>}</td>
          <td className="hidden py-3 pr-4 text-right tabular-nums sm:table-cell">{line.quantity}</td>
          <td className="hidden py-3 pr-4 text-right tabular-nums sm:table-cell">{formatUgx(line.unitPriceUgx)}</td>
          <td className="whitespace-nowrap py-3 text-right tabular-nums">{formatUgx(line.amountUgx)}</td>
        </tr>))}</tbody>
    </table>
    <p className="mt-4 flex items-baseline justify-end gap-4">
      <span className="font-semibold">{totalLabel}</span>
      <span className="text-lg font-semibold tabular-nums">{formatUgx(totalUgx)}</span>
    </p>
  </>;
}
