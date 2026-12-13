"use client";

import { useEffect, useState } from "react";
import type { User } from "firebase/auth";
import { formatKampalaDate, formatKampalaDateTime } from "@/lib/format/dates";
import { getRenewals, runRenewalsToday } from "./member-actions";

type Renewals = Extract<Awaited<ReturnType<typeof getRenewals>>, { ok: true }>["value"];
const day = (value: string) => formatKampalaDate(value + "T12:00:00+03:00");

/** Renewal progress for the year being collected, and the daily reminder and expiry run. */
export function RenewalsPanel({ user, onChanged }: { user: User; onChanged: (message: string) => void }) {
  const [renewals, setRenewals] = useState<Renewals>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    void user.getIdToken().then(getRenewals).then(r => {
      if (!current) return;
      if (r.ok) { setRenewals(r.value); setError(""); } else setError(r.message);
    }).catch(() => { if (current) setError("Could not load renewals. Try again."); });
    return () => { current = false; };
  }, [user, attempt]);

  async function run() {
    setBusy(true); setError("");
    try {
      const r = await runRenewalsToday(await user.getIdToken());
      if (!r.ok) { setError(r.message); return; }
      const { reminded, expired } = r.value;
      onChanged(reminded || expired
        ? `Renewal run complete: ${reminded} ${reminded === 1 ? "reminder" : "reminders"} sent, ${expired} ${expired === 1 ? "membership" : "memberships"} expired.`
        : "Renewal run complete: nothing was due today.");
      setAttempt(a => a + 1);
    } catch { setError("Could not run renewals. Check your connection and try again."); }
    finally { setBusy(false); }
  }

  if (!renewals) return error ? <p role="alert" className="mt-6">{error} <button onClick={() => setAttempt(a => a + 1)}>Retry</button></p> : null;
  const { year, paid, owing, expired, lastRun } = renewals;
  return <section className="panel mt-6" aria-labelledby="renewals-heading">
    <h2 id="renewals-heading">Renewals {year}</h2>
    <p className="text-sm text-slate-600">{renewals.nextOpens
      ? `This renewal season has closed; members who had not renewed were marked expired after ${day(renewals.graceEnds)}. The next season opens on ${day(renewals.nextOpens)}.`
      : `Members who have not renewed keep their benefits until ${day(renewals.graceEnds)} and are then marked expired.`}
      {" "}Reminders go out on 1 April, 15 May, 1 June and 1 August.</p>
    <dl className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
      {([["Renewed", paid], ["Still to renew", owing], ["Expired", expired]] as const).map(([label, value]) =>
        <div key={label} className="rounded-lg border border-slate-200 p-3">
          <dt className="text-sm text-slate-600">{label}</dt>
          <dd className="text-2xl font-semibold tabular-nums">{value.toLocaleString("en-UG")}</dd>
        </div>)}
    </dl>
    <p className="mt-4 text-sm text-slate-600">{lastRun?.at
      ? `Last run ${formatKampalaDateTime(lastRun.at)} by ${lastRun.by}: ${lastRun.reminded} reminders, ${lastRun.expired} expired.`
      : "The renewal run has not run yet. It runs every morning at 08:00."}</p>
    {renewals.canRun && <button className="mt-3" disabled={busy} onClick={() => void run()}>{busy ? "Running…" : "Run now"}</button>}
    {error && <p role="alert" className="mt-3">{error}</p>}
  </section>;
}
