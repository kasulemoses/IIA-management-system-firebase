import type { Metadata } from "next";
import { notFound } from "next/navigation";
import QRCode from "qrcode";
import { formatHours } from "@/features/certificates/model";
import { certificateByToken } from "@/features/certificates/service";
import { displayCode } from "@/features/letters/model";
import { formatKampalaDate } from "@/lib/format/dates";
import { PrintButton } from "@/lib/ui/print-button";

export const dynamic = "force-dynamic";
// Private link: keep it out of search engines and referrer headers.
export const metadata: Metadata = { title: "Certificate of attendance", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default async function CertificatePage({ params }: PageProps<"/certificates/[token]">) {
  const certificate = await certificateByToken((await params).token);
  if (!certificate) notFound();
  const qr = await QRCode.toString(certificate.verifyUrl, { type: "svg", errorCorrectionLevel: "M", margin: 2 });
  const verifyAt = new URL(certificate.verifyUrl);

  return (
    <article className="card p-6 text-center sm:p-12 print:shadow-none">
      <p className="text-lg font-semibold text-brand-950">{certificate.issuer.name}</p>
      <h1 className="mt-6 text-3xl font-semibold tracking-tight sm:text-4xl">Certificate of attendance</h1>
      <p className="mt-8 text-slate-700">This certifies that</p>
      <p className="mt-2 break-words text-2xl font-semibold sm:text-3xl">{certificate.name}</p>
      <p className="mt-6 text-slate-700">attended</p>
      <p className="mt-2 break-words text-xl font-semibold">{certificate.eventTitle}</p>
      <p className="mt-2">{certificate.schedule}</p>
      <p className="text-slate-700">{certificate.venue}</p>
      {certificate.cpdHours > 0 && <p className="mt-6 inline-block rounded-lg bg-brand-50 px-4 py-2 font-semibold text-brand-900 print:bg-transparent">
        {formatHours(certificate.cpdHours)} of Continuing Professional Development (CPD)</p>}
      <div className="mt-10">
        <p className="font-semibold">{certificate.signatory.name}</p>
        <p className="text-slate-700">{certificate.signatory.title}</p>
      </div>

      <section aria-label="Verification" className="mt-10 flex flex-wrap items-center justify-center gap-6 border-t border-slate-300 pt-6 text-left">
        <div role="img" aria-label="Verification QR code" className="w-24 shrink-0 [&>svg]:h-auto [&>svg]:w-full" dangerouslySetInnerHTML={{ __html: qr }} />
        <div className="min-w-0 text-sm">
          <p>Check this certificate at <span className="break-all font-semibold">{verifyAt.origin}/verify</span></p>
          <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
            <dt className="text-slate-600">Certificate</dt><dd className="font-mono font-semibold">{certificate.number}</dd>
            <dt className="text-slate-600">Code</dt><dd className="font-mono font-semibold">{displayCode(certificate.code)}</dd>
            <dt className="text-slate-600">Issued</dt><dd>{formatKampalaDate(certificate.issuedAt)}</dd>
          </dl>
        </div>
      </section>
      <PrintButton />
    </article>
  );
}
