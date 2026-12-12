"use client";

import { useEffect, useState } from "react";
import type { User } from "firebase/auth";
import { historyColumns, historyIssueLabels, historyKinds, historyLimits, type HistoryKind } from "@/features/history/model";
import { formatKampalaDateTime } from "@/lib/format/dates";
import { historyImports, importHistoryFile, previewHistoryFile } from "./history-actions";

type Preview = Extract<Awaited<ReturnType<typeof previewHistoryFile>>, { ok: true }>["value"];
type Batch = Extract<Awaited<ReturnType<typeof historyImports>>, { ok: true }>["value"][number];

const intro: Record<HistoryKind, string> = {
  payments: "Bring in past payments exported from EMiCros ERP. They are kept as history: they do not mark current invoices paid. " +
    "Each ERP reference is imported once, so the same file can be imported again safely.",
  attendance: "Bring in past event attendance exported from the Hostalite events app. Each person appears once per event, " +
    "so the same file can be imported again safely.",
};

/** Preview, then import, a payment or attendance history export from the old systems. */
export function HistoryImportPanel({ user, kind }: { user: User; kind: HistoryKind }) {
  const [file, setFile] = useState<File | null>(null);
  const [review, setReview] = useState<{ csv: string; preview: Preview }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [batches, setBatches] = useState<Batch[]>([]);
  const [refresh, setRefresh] = useState(0);
  const { label } = historyKinds[kind];
  const headingId = `history-${kind}-heading`;

  useEffect(() => {
    let current = true;
    void user.getIdToken().then(token => historyImports(token, kind)).then(r => { if (current && r.ok) setBatches(r.value); }).catch(() => {});
    return () => { current = false; };
  }, [user, kind, refresh]);

  async function preview() {
    setReview(undefined); setMessage(""); setError("");
    if (!file || file.size > historyLimits.bytes) { setError("Choose a CSV file of up to 2 MiB."); return; }
    setBusy(true);
    try {
      const csv = await file.text();
      const r = await previewHistoryFile(await user.getIdToken(), kind, csv);
      if (!r.ok) throw new Error(r.message);
      setReview({ csv, preview: r.value });
      if (r.value.completed) setMessage("This file has already been imported.");
    } catch (e) { setError(e instanceof Error ? e.message : "Preview failed. Try again."); }
    finally { setBusy(false); }
  }

  async function confirm() {
    if (!review) return;
    setBusy(true); setError("");
    try {
      for (;;) {
        const r = await importHistoryFile(await user.getIdToken(), kind, review.csv, review.preview.id);
        if (!r.ok) throw new Error(r.message);
        if (r.value.completed) {
          const { added, existing, skipped } = r.value.totals;
          setReview(undefined);
          setMessage(`Import complete: ${added} added, ${existing} already present, ${skipped} skipped with problems.`);
          setRefresh(n => n + 1);
          break;
        }
        setMessage(`Imported ${r.value.offset} of ${review.preview.total} rows…`);
      }
    } catch (e) { setError((e instanceof Error ? e.message : "Import interrupted.") + " Preview the same file to resume."); }
    finally { setBusy(false); }
  }

  const data = review?.preview;
  const columns = historyColumns[kind];
  return <section className="panel mt-6" aria-labelledby={headingId}>
    <h2 id={headingId}>Import {label}</h2>
    <p className="mb-3">{intro[kind]}</p>
    <p className="mb-4 text-sm text-slate-600">Columns: {columns.map((c, i) => <span key={c.name}>{i > 0 && ", "}
      <code>{c.name}</code>{c.required && " (required)"}</span>)}. Dates as YYYY-MM-DD. Up to 5,000 rows.</p>
    <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
      <label>{historyKinds[kind].short} CSV
        <input type="file" accept=".csv,text/csv" disabled={busy} onChange={e => { setFile(e.target.files?.[0] ?? null); setReview(undefined); setMessage(""); }} />
      </label>
      <button type="button" disabled={busy || !file} onClick={() => void preview()}>Preview file</button>
    </div>
    {error && <p role="alert" className="mt-3">{error}</p>}
    {message && <p role="status" className="notice mt-3">{message}</p>}

    {data && !data.completed && <div className="mt-5">
      <dl className="report-tiles">
        {([["New", data.counts.new], ["Already imported", data.counts.existing], ["With problems", data.counts.problem],
          ["Not yet linked to a member", data.counts.unmatched]] as const).map(([name, value]) =>
          <div key={name} className="report-tile"><dt>{name}</dt><dd className="report-value">{value.toLocaleString("en-UG")}</dd></div>)}
      </dl>
      {data.counts.unmatched > 0 && <p className="mt-3 text-sm text-slate-600">
        Rows not yet linked have no Global ID or email that matches the member register. They are still imported, and appear in a
        member&apos;s portal once that member is in the register.</p>}
      {data.problems.length > 0 && <>
        <h3 className="section-title mt-5">Rows with problems (skipped)</h3>
        <ul className="divide-y divide-slate-200" aria-label="Rows with problems">{data.problems.map(p =>
          <li key={p.row} className="break-words py-2">
            <strong>Row {p.row}</strong>{p.summary && <> · {p.summary}</>}
            <span className="block text-sm text-red-700">{p.issues.map(i => historyIssueLabels[i] ?? i).join("; ")}</span>
          </li>)}</ul>
        {data.counts.problem > data.problems.length && <p className="text-sm">Showing the first {data.problems.length} problems.</p>}
      </>}
      <div className="mt-5 flex flex-wrap items-center gap-3">
        <button className="primary" disabled={busy || data.counts.new === 0} onClick={() => void confirm()}>
          {data.counts.new === 0 ? "Nothing new to import" : `Import ${data.counts.new.toLocaleString("en-UG")} new rows`}</button>
        <button type="button" disabled={busy} onClick={() => { setReview(undefined); setMessage(""); }}>Cancel</button>
      </div>
    </div>}

    {batches.length > 0 && <>
      <h3 className="section-title mt-6">Recent imports</h3>
      <ul className="divide-y divide-slate-200">{batches.map(b => <li key={b.id} className="break-words py-2">
        <strong>{b.completed ? "Complete" : "In progress"}</strong> · {b.totals.added} added · {b.totals.existing} already present ·{" "}
        {b.totals.skipped} skipped
        <span className="block text-sm text-slate-600">{b.total} rows · started by {b.actor} · updated {formatKampalaDateTime(b.at)}</span>
      </li>)}</ul>
    </>}
  </section>;
}
