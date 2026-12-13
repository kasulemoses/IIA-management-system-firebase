"use client";

import { useState } from "react";
import type { User } from "firebase/auth";
import { formatUgx } from "@/features/events/event-time";
import { decisionLabels } from "@/features/payments/model";
import { matchLabels, statementSources, type StatementSource } from "@/features/reconciliation/labels";
import { formatKampalaDate } from "@/lib/format/dates";
import { previewStatement, recordFromStatement } from "./payment-actions";

type Reconciliation = Extract<Awaited<ReturnType<typeof previewStatement>>, { ok: true }>["value"];
type Line = Reconciliation["lines"][number];
type Outcomes = Extract<Awaited<ReturnType<typeof recordFromStatement>>, { ok: true }>["value"];
const day = (value: string) => formatKampalaDate(value + "T12:00:00+03:00");
const maxBytes = 2_000_000;
const tones: Record<Line["match"]["kind"], string> = {
  recorded: "bg-slate-100 text-slate-800", match: "bg-emerald-100 text-emerald-900", suggested: "bg-sky-100 text-sky-900",
  check: "bg-amber-100 text-amber-900", unmatched: "bg-red-100 text-red-900",
};

/** Upload an MTN, Airtel or bank statement and record its incoming payments against invoices. */
export function ReconcilePanel({ user, onRecorded }: { user: User; onRecorded: (message: string) => void }) {
  const [source, setSource] = useState<StatementSource>("mtn");
  const [file, setFile] = useState<File | null>(null);
  const [review, setReview] = useState<{ csv: string; source: StatementSource; data: Reconciliation }>();
  const [picked, setPicked] = useState<Record<number, boolean>>({});
  const [invoice, setInvoice] = useState<Record<number, string>>({});
  const [outcomes, setOutcomes] = useState<Outcomes>([]);
  const [showRecorded, setShowRecorded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function load(csv: string, kind: StatementSource) {
    const r = await previewStatement(await user.getIdToken(), kind, csv);
    if (!r.ok) throw new Error(r.message);
    setReview({ csv, source: kind, data: r.value });
    setPicked(Object.fromEntries(r.value.lines.map(l => [l.row, l.match.kind === "match"])));
    setInvoice(Object.fromEntries(r.value.lines.map(l => [l.row, "invoiceNumber" in l.match ? l.match.invoiceNumber : l.quotedInvoice ?? ""])));
  }

  async function check() {
    setError(""); setOutcomes([]); setReview(undefined);
    if (!file || file.size > maxBytes) { setError("Choose a CSV file of up to 2 MB."); return; }
    setBusy(true);
    try { await load(await file.text(), source); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not read the statement. Try again."); }
    finally { setBusy(false); }
  }

  async function record() {
    if (!review) return;
    const picks = review.data.lines.filter(l => picked[l.row] && l.match.kind !== "recorded").map(l => ({ row: l.row, invoiceNumber: invoice[l.row] ?? "" }));
    if (!picks.length) { setError("Tick at least one line to record."); return; }
    setBusy(true); setError("");
    try {
      const r = await recordFromStatement(await user.getIdToken(), review.source, review.csv, picks);
      if (!r.ok) throw new Error(r.message);
      setOutcomes(r.value);
      const done = r.value.filter(o => o.ok).length;
      if (done) onRecorded(`${done} ${done === 1 ? "payment" : "payments"} recorded from the statement. Each now awaits Management's approval.`);
      await load(review.csv, review.source);
    } catch (e) { setError(e instanceof Error ? e.message : "Recording was interrupted. Check the statement again to see what was recorded."); }
    finally { setBusy(false); }
  }

  const data = review?.data;
  const count = (kind: Line["match"]["kind"]) => data?.lines.filter(l => l.match.kind === kind).length ?? 0;
  const shown = data?.lines.filter(l => showRecorded || l.match.kind !== "recorded") ?? [];
  const ticked = data?.lines.filter(l => picked[l.row] && l.match.kind !== "recorded") ?? [];
  const failed = outcomes.filter(o => !o.ok);

  return <section className="panel mt-6" aria-labelledby="reconcile-heading">
    <h2 id="reconcile-heading">Reconcile a statement</h2>
    <p>Upload a CSV export of an MTN, Airtel or bank statement. Incoming lines are matched to invoices; tick the ones to record.
      Each recorded payment still needs Management&apos;s approval.</p>
    <div className="mt-4 grid gap-3 sm:grid-cols-2">
      <label>Statement
        <select value={source} onChange={e => { setSource(e.target.value as StatementSource); setReview(undefined); }}>
          {Object.entries(statementSources).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
      <label>CSV file
        <input type="file" accept=".csv,text/csv" onChange={e => { setFile(e.target.files?.[0] ?? null); setReview(undefined); }} /></label>
    </div>
    <button className="mt-3" disabled={busy || !file} onClick={() => void check()}>{busy && !review ? "Checking…" : "Check statement"}</button>
    {error && <p role="alert" className="mt-3">{error}</p>}

    {data && <div className="mt-6">
      <p className="font-semibold">{statementSources[review!.source]}{data.period ? `, ${day(data.period.from)} to ${day(data.period.to)}` : ""}</p>
      <ul className="mt-2 flex flex-wrap gap-2 text-sm" aria-label="Statement summary">
        {(["match", "suggested", "check", "unmatched", "recorded"] as const).map(kind =>
          <li key={kind} className={`rounded px-2 py-0.5 font-semibold ${tones[kind]}`}>{matchLabels[kind]}: {count(kind)}</li>)}
        {data.outgoing > 0 && <li className="rounded bg-slate-100 px-2 py-0.5">Outgoing lines left out: {data.outgoing}</li>}
      </ul>

      {failed.length > 0 && <div role="alert" className="mt-4">
        <p className="font-semibold">Not recorded:</p>
        <ul className="list-disc pl-5">{failed.map(o => <li key={o.row}>Line {o.row}: {"message" in o ? o.message : ""}</li>)}</ul>
      </div>}

      {data.problems.length > 0 && <details className="mt-4">
        <summary>{data.problems.length} {data.problems.length === 1 ? "line" : "lines"} could not be read</summary>
        <ul className="mt-2 text-sm">{data.problems.map(p => <li key={p.row} className="break-words">Line {p.row}: {p.message} <span className="text-slate-600">({p.text})</span></li>)}</ul>
      </details>}

      {count("recorded") > 0 && <label className="choice mt-4">
        <input type="checkbox" checked={showRecorded} onChange={e => setShowRecorded(e.target.checked)} /> Show lines already recorded</label>}

      {shown.length === 0
        ? <p className="mt-4">{data.lines.length ? "Every incoming line is already recorded." : "The statement has no incoming payments."}</p>
        : <ul className="mt-4 divide-y divide-slate-200" aria-label="Statement lines">{shown.map(line => {
          const m = line.match;
          const recorded = m.kind === "recorded";
          return <li key={line.row} className="grid gap-2 py-3 sm:grid-cols-[auto_1fr_auto] sm:items-start" aria-label={`Line ${line.row}`}>
            {recorded ? <span className="hidden sm:block sm:w-5" /> :
              <input type="checkbox" aria-label={`Record line ${line.row}`} className="mt-1" checked={Boolean(picked[line.row])}
                onChange={e => setPicked(p => ({ ...p, [line.row]: e.target.checked }))} />}
            <div className="min-w-0">
              <p className="break-words"><span className="font-semibold">{formatUgx(line.amountUgx)}</span> · {day(line.paidOn)} ·{" "}
                <span className="font-mono">{line.reference}</span></p>
              {(line.payer || line.details) && <p className="break-words text-sm text-slate-600">{[line.payer, line.details].filter(Boolean).join(" · ")}</p>}
              <p className="mt-1 text-sm"><span className={`rounded px-2 py-0.5 font-semibold ${tones[m.kind]}`}>{matchLabels[m.kind]}</span>{" "}
                {m.kind === "recorded" && <>against {m.invoiceNumber}{m.amountDiffers && " — the recorded amount differs"}</>}
                {(m.kind === "match" || m.kind === "suggested") && <>{m.invoiceNumber} · {m.billTo}</>}
                {m.kind === "check" && <>{m.invoiceNumber} · {m.billTo}: {m.reason}</>}
                {m.kind === "unmatched" && (line.quotedInvoice ? <>The statement quotes {line.quotedInvoice}, which does not exist</> : <>Enter the invoice number to record it</>)}
              </p>
            </div>
            {!recorded && <label className="text-sm sm:w-48">Invoice for line {line.row}
              <input value={invoice[line.row] ?? ""} placeholder="INV-2027-000042" className="font-mono"
                onChange={e => { const v = e.target.value; setInvoice(i => ({ ...i, [line.row]: v })); if (v) setPicked(p => ({ ...p, [line.row]: true })); }} /></label>}
          </li>;
        })}</ul>}

      {ticked.length > 0 && <button className="mt-4" disabled={busy} onClick={() => void record()}>
        {busy ? "Recording…" : `Record ${ticked.length} ${ticked.length === 1 ? "payment" : "payments"} (${formatUgx(ticked.reduce((s, l) => s + l.amountUgx, 0))})`}</button>}

      {data.notOnStatement.length > 0 && <div className="mt-6">
        <h3 className="font-semibold">Recorded but not on this statement ({data.notOnStatement.length})</h3>
        <p className="text-sm text-slate-600">Payments recorded as {statementSources[review!.source].replace(" statement", "")} in this period that the statement does not show. Check them before approval.</p>
        <ul className="mt-2 divide-y divide-slate-200 text-sm">{data.notOnStatement.map(p => <li key={p.reference} className="break-words py-2">
          {formatUgx(p.amountUgx)} · {day(p.paidOn)} · <span className="font-mono">{p.reference}</span> · {p.invoiceNumber} · {decisionLabels[p.status]}</li>)}</ul>
      </div>}
    </div>}
  </section>;
}
