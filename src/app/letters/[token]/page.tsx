import type { Metadata } from "next";
import { notFound } from "next/navigation";
import QRCode from "qrcode";
import { displayCode } from "@/features/letters/model";
import { letterByToken } from "@/features/letters/service";
import { formatKampalaDate } from "@/lib/format/dates";
import { PrintButton } from "@/lib/ui/print-button";

export const dynamic = "force-dynamic";
// Private link: keep it out of search engines and referrer headers.
export const metadata: Metadata = { title: "Letter of good standing", robots: { index: false, follow: false }, referrer: "no-referrer" };

const day = (value: string) => formatKampalaDate(value + "T12:00:00+03:00");

export default async function LetterPage({ params }: PageProps<"/letters/[token]">) {
  const letter = await letterByToken((await params).token);
  if (!letter) notFound();
  const qr = await QRCode.toString(letter.verifyUrl, { type: "svg", errorCorrectionLevel: "M", margin: 2 });
  const verifyAt = new URL(letter.verifyUrl);

  return (
    <article className="card p-6 sm:p-10 print:border-0 print:p-0 print:shadow-none">
      {letter.status !== "valid" && <p role="alert" className="mb-6 rounded-xl border border-red-200 bg-red-50 p-4 font-semibold text-red-900 print:hidden">
        This letter is {letter.status === "expired" ? `no longer valid: it expired on ${day(letter.validUntil)}` : "withdrawn and must not be relied on"}.</p>}
      <header className="flex flex-wrap items-start justify-between gap-6 border-b border-slate-300 pb-6">
        <div>
          <p className="text-xl font-semibold text-brand-950">{letter.issuer.name}</p>
          {letter.issuer.details.map(line => <p key={line} className="text-sm text-slate-700">{line}</p>)}
        </div>
        <div className="sm:text-right">
          <p className="font-mono">{letter.number}</p>
          <p className="text-sm text-slate-700">{formatKampalaDate(letter.issuedAt)}</p>
        </div>
      </header>

      <p className="mt-8">{letter.addressee ? <>To: <span className="break-words">{letter.addressee}</span></> : "To whom it may concern"}</p>
      <h1 className="mt-6 text-2xl font-semibold tracking-tight sm:text-3xl">Letter of good standing</h1>
      <div className="mt-4 max-w-prose space-y-4 leading-relaxed">
        <p>This is to confirm that <strong className="break-words">{letter.name}</strong>
          {letter.globalId && <> (IIA membership number <span className="font-mono">{letter.globalId}</span>)</>} is a
          {letter.category ? ` ${letter.category.toLowerCase()}` : ""} member of the Institute of Internal Auditors Uganda in good standing.</p>
        <p>Their annual subscription is paid through {day(letter.validUntil)}, and as a member they are bound by the
          IIA Code of Ethics.</p>
        <p>This letter is valid until {day(letter.validUntil)}.</p>
      </div>
      <div className="mt-10">
        <p className="font-semibold">{letter.signatory.name}</p>
        <p className="text-slate-700">{letter.signatory.title}</p>
      </div>

      <section aria-label="Verification" className="mt-10 flex flex-wrap items-center gap-6 border-t border-slate-300 pt-6">
        <div role="img" aria-label="Verification QR code" className="w-28 shrink-0 [&>svg]:h-auto [&>svg]:w-full" dangerouslySetInnerHTML={{ __html: qr }} />
        <div className="min-w-0 flex-1 text-sm">
          <p>To check this letter, scan the code or go to <span className="break-all font-semibold">{verifyAt.origin}/verify</span> and enter:</p>
          <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
            <dt className="text-slate-600">Letter</dt><dd className="font-mono font-semibold">{letter.number}</dd>
            <dt className="text-slate-600">Code</dt><dd className="font-mono font-semibold">{displayCode(letter.code)}</dd>
          </dl>
        </div>
      </section>
      <PrintButton />
    </article>
  );
}
