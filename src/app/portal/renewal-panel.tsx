"use client";

import { useEffect, useState } from "react";
import type { User } from "firebase/auth";
import { formatUgx } from "@/features/events/event-time";
import { formatKampalaDate } from "@/lib/format/dates";
import { getMyRenewal, renewMembership } from "./actions";

type Renewal = Extract<Awaited<ReturnType<typeof getMyRenewal>>, { ok: true }>["value"];
const day = (value: string) => formatKampalaDate(value + "T12:00:00+03:00");

/** Renew and pay (§4): the subscription the member can pay for now, and its invoice. */
export function RenewalPanel({ user }: { user: User }) {
  const [renewal, setRenewal] = useState<Renewal>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let current = true;
    void user.getIdToken().then(getMyRenewal).then(r => {
      if (!current) return;
      if (r.ok) setRenewal(r.value); else setError(r.message);
    }).catch(() => { if (current) setError("Could not check your subscription. Reload the page to try again."); });
    return () => { current = false; };
  }, [user]);

  async function renew() {
    setBusy(true); setError("");
    try {
      const r = await renewMembership(await user.getIdToken());
      if (r.ok) window.location.assign(r.value.invoicePath); else setError(r.message);
    } catch { setError("Could not prepare your invoice. Check your connection and try again."); }
    finally { setBusy(false); }
  }

  if (!renewal) return error ? <p role="alert" className="mt-4 font-semibold text-red-700">{error}</p> : null;
  const { offer, invoice } = renewal;
  if (offer.kind === "contact") return null;
  if (offer.kind === "paid") {
    return <p className="mt-4 text-sm text-slate-600">Renewal for the next membership year opens on {day(offer.opensOn)}.</p>;
  }
  const awaiting = invoice?.status === "unpaid";
  return <section aria-labelledby="renewal-heading" className="card mt-6 border-l-4 border-l-brand-700 p-6">
    <h2 id="renewal-heading" className="text-lg font-semibold">Subscription {offer.year.label}</h2>
    <p className="mt-1 text-slate-600">1 June {offer.year.start} to 31 May {offer.year.start + 1}</p>
    <ul className="mt-4 divide-y divide-slate-200">
      {offer.lines.map(line => <li key={line.description} className="flex flex-wrap justify-between gap-x-4 py-2">
        <span className="min-w-0 break-words">{line.description}</span>
        <span className="font-semibold tabular-nums">{formatUgx(line.amountUgx)}</span>
      </li>)}
      {offer.lines.length > 1 && <li className="flex justify-between gap-4 py-2 font-semibold">
        <span>Total</span><span className="tabular-nums">{formatUgx(offer.totalUgx)}</span></li>}
    </ul>
    {awaiting && <p className="mt-4">Invoice <strong>{invoice.number}</strong> has been issued. Please quote it when you pay; your membership is renewed once Finance confirms the payment.</p>}
    <button className="btn btn-primary mt-4" disabled={busy} onClick={() => void renew()}>
      {busy ? "Preparing…" : awaiting ? `View invoice ${invoice.number}` : `Renew for ${offer.year.label}: get your invoice`}</button>
    {error && <p role="alert" className="mt-3 font-semibold text-red-700">{error}</p>}
  </section>;
}
