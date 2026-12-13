"use client";

import { useEffect, useState } from "react";
import type { User } from "firebase/auth";
import { formatHours } from "@/features/certificates/model";
import { getEventCertificates, issueCertificates } from "./registration-actions";
import { Tile, number } from "./report-parts";

type Progress = Extract<Awaited<ReturnType<typeof getEventCertificates>>, { ok: true }>["value"];

/** Certificates of attendance for one event: issued, waiting on payment, and Issue now. */
export function CertificatesPanel({ user, slug }: { user: User; slug: string }) {
  const [progress, setProgress] = useState<Progress>();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    void user.getIdToken().then(token => getEventCertificates(token, slug)).then(r => {
      if (!current) return;
      if (r.ok) { setProgress(r.value); setError(""); } else setError(r.message);
    }).catch(() => { if (current) setError("Could not load certificates. Try again."); });
    return () => { current = false; };
  }, [user, slug, attempt]);

  async function issue() {
    setBusy(true); setError(""); setNotice("");
    try {
      const r = await issueCertificates(await user.getIdToken(), slug);
      if (!r.ok) { setError(r.message); return; }
      setNotice(r.value.issued ? `${r.value.issued} ${r.value.issued === 1 ? "certificate" : "certificates"} issued and emailed.` : "No certificates were due.");
      setAttempt(a => a + 1);
    } catch { setError("Could not issue certificates. Check your connection and try again."); }
    finally { setBusy(false); }
  }

  if (!progress) return error ? <p role="alert">{error}</p> : null;
  const due = progress.attended - progress.awaitingPayment - progress.issued;
  return <section aria-labelledby="certificates-heading" className="panel">
    <h2 id="certificates-heading">Certificates of attendance</h2>
    <p className="text-sm text-slate-600">
      {progress.ended
        ? "Issued every morning to participants who attended (checked in, or registered online) and whose ticket is paid or free."
        : "Certificates are issued automatically after the event ends."}
      {progress.cpdHours > 0 ? ` Each carries ${formatHours(progress.cpdHours)} of CPD.` : " This event carries no CPD hours."}</p>
    <dl className="report-tiles mt-3">
      <Tile label="Issued" value={number(progress.issued)} />
      <Tile label="Waiting for payment" value={number(progress.awaitingPayment)} note="Attended, invoice unpaid" />
      {progress.ended && <Tile label="Due now" value={number(Math.max(0, due))} note="Issued at the next morning run" />}
    </dl>
    {progress.canIssue && progress.ended && due > 0 &&
      <button className="mt-3 print:hidden" disabled={busy} onClick={() => void issue()}>{busy ? "Issuing…" : "Issue certificates now"}</button>}
    {notice && <p role="status" className="mt-3">{notice}</p>}
    {error && <p role="alert" className="mt-3">{error}</p>}
  </section>;
}
