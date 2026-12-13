import type { Metadata } from "next";
import { formatHours } from "@/features/certificates/model";
import { verifyCertificate } from "@/features/certificates/service";
import { LetterStatusBadge } from "@/features/letters/status-badge";
import { verifyLetter } from "@/features/letters/service";
import { formatKampalaDate } from "@/lib/format/dates";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Verify a letter or certificate", robots: { index: false, follow: false }, referrer: "no-referrer" };

const day = (value: string) => formatKampalaDate(value + "T12:00:00+03:00");
const explain = {
  valid: "IIA Uganda issued this letter and it is valid.",
  expired: "IIA Uganda issued this letter, but its validity period has ended. Ask the member for a current letter.",
  withdrawn: "IIA Uganda has withdrawn this letter. It must not be relied on.",
} as const;

function Facts({ rows }: { rows: readonly (readonly [string, string])[] }) {
  return <dl className="mt-4 grid gap-x-8 gap-y-3 sm:grid-cols-2">
    {rows.map(([label, value]) => <div key={label} className="min-w-0">
      <dt className="text-sm text-slate-600">{label}</dt>
      <dd className="break-words font-semibold">{value}</dd>
    </div>)}
  </dl>;
}

/** Public check for anyone shown a letter of good standing or a certificate of attendance. */
export default async function VerifyPage({ searchParams }: PageProps<"/verify">) {
  const params = await searchParams;
  const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? "";
  // Letters printed before certificates existed use ?letter=.
  const number = (one(params.number) || one(params.letter)).slice(0, 40);
  const code = one(params.code).slice(0, 40);
  const asked = Boolean(number || code);
  const isCertificate = number.trim().toUpperCase().startsWith("CERT");
  const letter = asked && !isCertificate ? await verifyLetter(number, code) : null;
  const certificate = asked && isCertificate ? await verifyCertificate(number, code) : null;

  return <div className="mx-auto max-w-xl">
    <p className="text-sm font-semibold uppercase tracking-wider text-brand-700">IIA Uganda</p>
    <h1 className="mt-1 text-3xl font-semibold tracking-tight">Verify a letter or certificate</h1>
    <p className="mt-3 text-slate-700">Enter the number and verification code printed at the foot of the letter of good standing or certificate of attendance.</p>

    {letter && <section aria-label="Verification result" className="card mt-6 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="font-mono font-semibold">{letter.number}</p>
        <LetterStatusBadge status={letter.status} />
      </div>
      <p className="mt-3 font-semibold">{explain[letter.status]}</p>
      <Facts rows={[
        ["Member", letter.name],
        ["IIA membership number", letter.globalId ?? "Not yet issued by IIA Global"],
        ["Issued", letter.issuedOn ? formatKampalaDate(letter.issuedOn) : "—"],
        ["Valid until", day(letter.validUntil)],
      ]} />
    </section>}
    {certificate && <section aria-label="Verification result" className="card mt-6 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="font-mono font-semibold">{certificate.number}</p>
        <span className="inline-block rounded bg-emerald-100 px-2 py-0.5 text-sm font-semibold text-emerald-900">Valid</span>
      </div>
      <p className="mt-3 font-semibold">IIA Uganda issued this certificate of attendance.</p>
      <Facts rows={[
        ["Participant", certificate.name],
        ["Event", certificate.eventTitle],
        ["Date", certificate.schedule],
        ["CPD", certificate.cpdHours > 0 ? formatHours(certificate.cpdHours) : "None"],
      ]} />
    </section>}
    {asked && !letter && !certificate && <p role="alert" className="mt-6 rounded-xl border border-red-200 bg-red-50 p-4 font-semibold text-red-900">
      Nothing matches that number and code. Check both against the document, or contact IIA Uganda.</p>}

    <form method="get" action="/verify" className="registration card mt-6 grid gap-4 p-6">
      <label className="grid gap-1"><span className="font-medium">Letter or certificate number</span>
        <input name="number" defaultValue={number} required placeholder="GS-2026-00001 or CERT-2026-000001" autoComplete="off" className="font-mono" /></label>
      <label className="grid gap-1"><span className="font-medium">Verification code</span>
        <input name="code" defaultValue={code} required placeholder="ABCDE-FGH23" autoComplete="off" className="font-mono" /></label>
      <button className="btn btn-primary justify-self-start">Check</button>
    </form>
  </div>;
}
