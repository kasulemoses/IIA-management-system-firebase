import type { Metadata } from "next";
import { LetterStatusBadge } from "@/features/letters/status-badge";
import { verifyLetter } from "@/features/letters/service";
import { formatKampalaDate } from "@/lib/format/dates";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Verify a letter of good standing", robots: { index: false, follow: false }, referrer: "no-referrer" };

const day = (value: string) => formatKampalaDate(value + "T12:00:00+03:00");
const explain = {
  valid: "IIA Uganda issued this letter and it is valid.",
  expired: "IIA Uganda issued this letter, but its validity period has ended. Ask the member for a current letter.",
  withdrawn: "IIA Uganda has withdrawn this letter. It must not be relied on.",
} as const;

/** Public check for employers and others shown a letter (§4). */
export default async function VerifyPage({ searchParams }: PageProps<"/verify">) {
  const params = await searchParams;
  const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? "";
  const number = one(params.letter).slice(0, 40);
  const code = one(params.code).slice(0, 40);
  const asked = Boolean(number || code);
  const result = asked ? await verifyLetter(number, code) : null;

  return <div className="mx-auto max-w-xl">
    <p className="text-sm font-semibold uppercase tracking-wider text-brand-700">IIA Uganda</p>
    <h1 className="mt-1 text-3xl font-semibold tracking-tight">Verify a letter of good standing</h1>
    <p className="mt-3 text-slate-700">Enter the letter number and verification code printed at the foot of the letter.</p>

    {result && <section aria-label="Verification result" className="card mt-6 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="font-mono font-semibold">{result.number}</p>
        <LetterStatusBadge status={result.status} />
      </div>
      <p className="mt-3 font-semibold">{explain[result.status]}</p>
      <dl className="mt-4 grid gap-x-8 gap-y-3 sm:grid-cols-2">
        {([
          ["Member", result.name],
          ["IIA membership number", result.globalId ?? "Not yet issued by IIA Global"],
          ["Issued", result.issuedOn ? formatKampalaDate(result.issuedOn) : "—"],
          ["Valid until", day(result.validUntil)],
        ] as const).map(([label, value]) => <div key={label} className="min-w-0">
          <dt className="text-sm text-slate-600">{label}</dt>
          <dd className="break-words font-semibold">{value}</dd>
        </div>)}
      </dl>
    </section>}
    {asked && !result && <p role="alert" className="mt-6 rounded-xl border border-red-200 bg-red-50 p-4 font-semibold text-red-900">
      No letter matches that number and code. Check both against the letter, or contact IIA Uganda.</p>}

    <form method="get" action="/verify" className="registration card mt-6 grid gap-4 p-6">
      <label className="grid gap-1"><span className="font-medium">Letter number</span>
        <input name="letter" defaultValue={number} required placeholder="GS-2026-00001" autoComplete="off" className="font-mono" /></label>
      <label className="grid gap-1"><span className="font-medium">Verification code</span>
        <input name="code" defaultValue={code} required placeholder="ABCDE-FGH23" autoComplete="off" className="font-mono" /></label>
      <button className="btn btn-primary justify-self-start">Check letter</button>
    </form>
  </div>;
}
