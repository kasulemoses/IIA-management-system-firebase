"use client";

import { useEffect, useState } from "react";
import type { User } from "firebase/auth";
import { formatHours } from "@/features/certificates/model";
import { formatKampalaDate } from "@/lib/format/dates";
import { getMyCpd, openCertificate } from "./actions";

type Cpd = Extract<Awaited<ReturnType<typeof getMyCpd>>, { ok: true }>["value"];
const day = (value: string) => formatKampalaDate(value + "T12:00:00+03:00");

/** CPD hours by year, and certificates of attendance to open or print. */
export function CpdPanel({ user }: { user: User }) {
  const [cpd, setCpd] = useState<Cpd>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let current = true;
    void user.getIdToken().then(getMyCpd).then(r => {
      if (!current) return;
      if (r.ok) setCpd(r.value); else setError(r.message);
    }).catch(() => { if (current) setError("Could not load your CPD record. Reload the page to try again."); });
    return () => { current = false; };
  }, [user]);

  async function open(number: string) {
    setBusy(true); setError("");
    try {
      const r = await openCertificate(await user.getIdToken(), number);
      if (r.ok) window.location.assign(r.value); else setError(r.message);
    } catch { setError("Could not open the certificate. Try again."); }
    finally { setBusy(false); }
  }

  if (!cpd) return error ? <p role="alert" className="mt-4 font-semibold text-red-700">{error}</p> : null;
  return <section aria-labelledby="cpd-heading" className="card mt-8 p-6">
    <h2 id="cpd-heading" className="text-lg font-semibold">CPD and certificates</h2>
    {cpd.years.length === 0
      ? <p className="mt-2 text-slate-600">No CPD recorded yet. Certificates of attendance, with their CPD hours, are issued after events you attend once your ticket is paid.</p>
      : <div className="mt-4 space-y-5">{cpd.years.map(year => <div key={year.year}>
        <h3 className="flex flex-wrap justify-between gap-2 font-semibold"><span>{year.year}</span><span>{formatHours(year.hours)}</span></h3>
        <ul className="mt-1 divide-y divide-slate-200 text-sm">{year.entries.map((e, i) => <li key={i} className="flex flex-wrap justify-between gap-x-4 py-2">
          <span className="min-w-0 break-words">{e.title} · {day(e.date)}{e.source === "imported" && <span className="text-slate-600"> · earlier record</span>}</span>
          <span className="tabular-nums">{formatHours(e.hours)}</span>
        </li>)}</ul>
      </div>)}</div>}
    {cpd.certificates.length > 0 && <ul className="mt-6 flex flex-wrap gap-2 border-t border-slate-200 pt-4" aria-label="Your certificates">
      {cpd.certificates.map(c => <li key={c.number}>
        <button className="btn btn-sm" disabled={busy} onClick={() => void open(c.number)} aria-label={`Certificate for ${c.eventTitle}`}>
          Certificate: {c.eventTitle}</button>
      </li>)}
    </ul>}
    {error && <p role="alert" className="mt-3 font-semibold text-red-700">{error}</p>}
  </section>;
}
