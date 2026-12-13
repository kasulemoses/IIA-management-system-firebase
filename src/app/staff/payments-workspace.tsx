"use client";

import { useEffect, useState, type FormEvent } from "react";
import type { User } from "firebase/auth";
import { HistoryImportPanel } from "./history-import-panel";
import { ReconcilePanel } from "./reconcile-panel";
import { formatUgx } from "@/features/events/event-time";
import { invoiceStatusLabels } from "@/features/invoices/model";
import { decisionLabels, paymentFlags, paymentLimits, paymentMethods, type PaymentMethod } from "@/features/payments/model";
import { formatKampalaDate, formatKampalaDateTime, kampalaToday } from "@/lib/format/dates";
import { addPayment, approve, findInvoice, getPayments, reject } from "./payment-actions";

type Overview = Extract<Awaited<ReturnType<typeof getPayments>>, { ok: true }>["value"];
type Payment = Overview["pending"][number];
type Invoice = Extract<Awaited<ReturnType<typeof findInvoice>>, { ok: true }>["value"];

export function PaymentsWorkspace({ user }: { user: User }) {
  const [overview, setOverview] = useState<Overview>();
  const [refresh, setRefresh] = useState(0);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    let current = true;
    void user.getIdToken().then(getPayments).then(r => {
      if (!current) return;
      if (r.ok) { setOverview(r.value); setError(""); } else setError(r.message);
    }).catch(() => { if (current) setError("Could not load payments. Try again."); });
    return () => { current = false; };
  }, [user, refresh]);

  const changed = (message: string) => { setNotice(message); setRefresh(n => n + 1); };

  return <>
    <h1>Payments</h1>
    <p className="mb-6">Every payment needs two people: one records it, a different person approves it. Only approval marks the invoice paid and sends the receipt.</p>
    {error && <p role="alert" className="mb-4">{error}</p>}
    {notice && <p role="status" className="notice mb-4">{notice}</p>}
    {overview?.canRecord && <RecordPayment user={user} onRecorded={changed} />}
    {overview?.canRecord && <ReconcilePanel user={user} onRecorded={changed} />}
    {overview && <section className="mt-8" aria-labelledby="pending-heading">
      <h2 id="pending-heading">Awaiting approval ({overview.pending.length})</h2>
      {overview.pending.length === 0 ? <p>No payments are awaiting approval.</p> :
        <ul className="grid gap-3">{overview.pending.map(p =>
          <PendingPayment key={p.id} user={user} payment={p} canDecide={overview.canApprove && p.recordedByUid !== overview.me}
            mine={p.recordedByUid === overview.me} onDecided={changed} onError={setError} />)}</ul>}
    </section>}
    {overview && overview.decided.length > 0 && <section className="mt-8" aria-labelledby="decided-heading">
      <h2 id="decided-heading">Recent decisions</h2>
      <ul className="panel divide-y divide-slate-200">{overview.decided.map(p =>
        <li key={p.id} className="break-words py-3 first:pt-0 last:pb-0">
          <p><span className="tag">{decisionLabels[p.status]}</span> <strong>{p.invoiceNumber}</strong> · {p.billTo} · {formatUgx(p.amountUgx)}</p>
          <p className="text-sm text-slate-600">{paymentMethods[p.method]} {p.reference} · recorded by {p.recordedBy} · decided by {p.decidedBy}
            {p.decidedAt && <> · {formatKampalaDateTime(p.decidedAt)}</>}</p>
          {p.receiptNumber && <p className="text-sm">Receipt <span className="font-mono">{p.receiptNumber}</span></p>}
          {p.rejectionReason && <p className="text-sm">Reason: {p.rejectionReason}</p>}
        </li>)}</ul>
    </section>}
    {overview?.canRecord && <HistoryImportPanel user={user} kind="payments" />}
  </>;
}

function RecordPayment({ user, onRecorded }: { user: User; onRecorded: (message: string) => void }) {
  const [number, setNumber] = useState("");
  const [invoice, setInvoice] = useState<Invoice | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function find(event: FormEvent) {
    event.preventDefault();
    setBusy(true); setError(""); setInvoice(null);
    try {
      const r = await findInvoice(await user.getIdToken(), number);
      if (r.ok) setInvoice(r.value); else setError(r.message);
    } catch { setError("Could not look up the invoice. Try again."); }
    finally { setBusy(false); }
  }

  async function record(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!invoice) return;
    const form = new FormData(event.currentTarget);
    const amount = Number(String(form.get("amount")).replace(/[,\s]/g, ""));
    setBusy(true); setError("");
    try {
      const r = await addPayment(await user.getIdToken(), {
        invoiceNumber: invoice.number, method: String(form.get("method")) as PaymentMethod,
        reference: String(form.get("reference")), amountUgx: Number.isFinite(amount) ? amount : -1,
        paidOn: String(form.get("paidOn")), notes: String(form.get("notes") ?? ""),
      });
      if (!r.ok) { setError(r.message); return; }
      setInvoice(null); setNumber("");
      onRecorded(r.value.flags.length
        ? `Payment recorded but flagged: ${r.value.flags.map(f => paymentFlags[f]).join("; ")}. Administrators have been notified.`
        : `Payment recorded for ${invoice.number}. It now needs approval by a second person.`);
    } catch { setError("Could not confirm the payment was recorded. Check the list before trying again."); }
    finally { setBusy(false); }
  }

  return <section className="panel" aria-labelledby="record-heading">
    <h2 id="record-heading">Record a payment</h2>
    <form onSubmit={find} className="flex flex-wrap items-end gap-3">
      <label className="min-w-0 flex-1">Invoice number<input value={number} required placeholder="INV-2027-000042" autoComplete="off"
        onChange={e => { setNumber(e.target.value); setInvoice(null); }} /></label>
      <button disabled={busy}>Find invoice</button>
    </form>
    {error && <p role="alert" className="mt-4">{error}</p>}
    {invoice && <div className="mt-6 grid gap-5">
      <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
        <p className="font-semibold">{invoice.number} · {invoiceStatusLabels[invoice.status]}</p>
        <p className="break-words">{invoice.billTo.organisation ? `${invoice.billTo.organisation} (${invoice.billTo.name})` : invoice.billTo.name} · {invoice.billTo.email}</p>
        {invoice.lines.map((line, i) => <p key={i} className="break-words text-sm">{line.description}</p>)}
        <p className="mt-1 font-semibold">Total {formatUgx(invoice.totalUgx)}</p>
        {invoice.payments.length > 0 && <p className="mt-2 text-sm">Already recorded: {invoice.payments.map(p =>
          `${formatUgx(p.amountUgx)} ${paymentMethods[p.method]} ${p.reference} (${decisionLabels[p.status]})`).join("; ")}</p>}
      </div>
      <form onSubmit={record}>
        <fieldset disabled={busy} className="grid gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <label>Payment method<select name="method" required defaultValue="">
              <option value="" disabled>Choose…</option>
              {(Object.keys(paymentMethods) as PaymentMethod[]).map(m => <option key={m} value={m}>{paymentMethods[m]}</option>)}
            </select></label>
            <label>Transaction reference<input name="reference" required maxLength={paymentLimits.reference} autoComplete="off" /></label>
            <label>Amount received (UGX)<input name="amount" required inputMode="numeric" defaultValue={String(invoice.totalUgx)} /></label>
            <label>Date received<input name="paidOn" type="date" required max={kampalaToday()} defaultValue={kampalaToday()} /></label>
          </div>
          <label>Notes (optional)<textarea name="notes" rows={2} maxLength={paymentLimits.notes} /></label>
          <div><button className="primary">Record payment</button></div>
        </fieldset>
      </form>
    </div>}
  </section>;
}

function PendingPayment({ user, payment: p, canDecide, mine, onDecided, onError }: {
  user: User; payment: Payment; canDecide: boolean; mine: boolean;
  onDecided: (message: string) => void; onError: (message: string) => void;
}) {
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  async function decide(kind: "approve" | "reject") {
    setBusy(true); onError("");
    try {
      const token = await user.getIdToken();
      const r = kind === "approve" ? await approve(token, p.id) : await reject(token, p.id, reason);
      if (!r.ok) { onError(r.message); return; }
      onDecided(kind === "approve" && r.value
        ? `Approved. Receipt ${r.value.receiptNumber} has been issued and emailed.`
        : `Payment for ${p.invoiceNumber} rejected.`);
    } catch { onError("Could not confirm the decision. Reload the list to check."); }
    finally { setBusy(false); }
  }

  return <li className={`panel ${p.flags.length ? "flagged" : ""}`}>
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <p className="break-words"><strong>{p.invoiceNumber}</strong> · {p.billTo}</p>
      <p className="font-semibold tabular-nums">{formatUgx(p.amountUgx)}</p>
    </div>
    <p className="break-words text-sm">{paymentMethods[p.method]} · reference <span className="font-mono">{p.reference}</span> · received {formatKampalaDate(p.paidOn + "T12:00:00+03:00")}</p>
    <p className="text-sm text-slate-600">Recorded by {p.recordedBy}{p.recordedAt && <> · {formatKampalaDateTime(p.recordedAt)}</>}</p>
    {p.notes && <p className="mt-1 break-words text-sm">Notes: {p.notes}</p>}
    {p.flags.length > 0 && <ul className="mt-2 text-sm font-semibold text-amber-900">{p.flags.map(f => <li key={f}>⚠ {paymentFlags[f]}</li>)}</ul>}
    {mine && <p className="mt-2 text-sm">Waiting for a second person to approve.</p>}
    {canDecide && !rejecting && <div className="mt-3 flex flex-wrap gap-2">
      <button className="primary" disabled={busy || p.flags.length > 0}
        aria-label={`Approve payment for ${p.invoiceNumber}`} onClick={() => void decide("approve")}>Approve</button>
      <button disabled={busy} aria-label={`Reject payment for ${p.invoiceNumber}`} onClick={() => setRejecting(true)}>Reject</button>
    </div>}
    {canDecide && rejecting && <form className="mt-3 grid gap-2" onSubmit={e => { e.preventDefault(); void decide("reject"); }}>
      <label>Reason for rejecting<textarea required rows={2} maxLength={paymentLimits.reason} value={reason} onChange={e => setReason(e.target.value)} /></label>
      <div className="flex flex-wrap gap-2">
        <button className="primary" disabled={busy}>Confirm rejection</button>
        <button type="button" disabled={busy} onClick={() => setRejecting(false)}>Cancel</button>
      </div>
    </form>}
  </li>;
}
