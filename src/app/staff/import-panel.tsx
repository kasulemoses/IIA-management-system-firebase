"use client";

import { useState } from "react";
import type { User } from "firebase/auth";
import { sources, issueLabels, countDecisions, type Source } from "@/features/members/model";
import { previewImport, confirmImport } from "./member-actions";

type Preview = Extract<Awaited<ReturnType<typeof previewImport>>, { ok: true }>["value"];
const pageSize = 20;

export function ImportPanel({ user, onImported }: { user: User; onImported: () => void }) {
  const [source, setSource] = useState<Source>("global");
  const [file, setFile] = useState<File | null>(null);
  const [review, setReview] = useState<{ csv: string; preview: Preview }>();
  const [page, setPage] = useState(0);
  const [heldOnly, setHeldOnly] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  function reset() { setReview(undefined); setPage(0); setHeldOnly(false); setMessage(""); setError(""); }

  async function preview() {
    reset();
    if (!file || file.size > 512 * 1024) { setError("Choose a CSV file of up to 512 KiB."); return; }
    setBusy(true);
    try {
      const csv = await file.text();
      const r = await previewImport(await user.getIdToken(), source, csv);
      if (!r.ok) throw new Error(r.message);
      setReview({ csv, preview: r.value });
      if (r.value.completed) setMessage("This file has already been processed.");
    } catch (e) { setError(e instanceof Error ? e.message : "Preview failed. Try again."); }
    finally { setBusy(false); }
  }

  async function confirm() {
    if (!review) return;
    setBusy(true); setError("");
    try {
      const accepted = review.preview.rows.filter(row => row.decision === "ready").map(row => row.row);
      for (;;) {
        const r = await confirmImport(await user.getIdToken(), source, review.csv, review.preview.id, accepted);
        if (!r.ok) throw new Error(r.message);
        if (r.value.completed) {
          const { imported, existing, held } = r.value.totals;
          setMessage(`Import complete. ${imported} imported, ${existing} existing, ${held} held for review.`);
          setReview(undefined); onImported(); break;
        }
        setMessage(`Checked ${r.value.offset} of ${review.preview.rows.length} rows…`);
      }
    } catch (e) { setError((e instanceof Error ? e.message : "Import interrupted.") + " Preview the same file to resume."); }
    finally { setBusy(false); }
  }

  const data = review?.preview;
  const counts = data && countDecisions(data.rows);
  const rows = data?.rows.filter(r => !heldOnly || r.decision === "held") ?? [];
  return <section className="panel min-w-0">
    <h2>Import members</h2>
    <p className="mb-4">Upload a CSV with source_record_id, global_member_id and member_status. You can also include full_name.</p>
    <fieldset disabled={busy} className="grid gap-4">
      <label>Source system<select className="rounded border border-stone-500 bg-white p-2" value={source} onChange={e => { setSource(e.target.value as Source); reset(); }}>
        {Object.entries(sources).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></label>
      <label>Member CSV<input type="file" accept=".csv,text/csv" onChange={e => { setFile(e.target.files?.[0] ?? null); reset(); }} /></label>
      <div><button disabled={!file} onClick={() => void preview()}>Preview CSV</button></div>
    </fieldset>
    {error && <p role="alert" className="mt-4">{error}</p>}
    {message && <p role="status" className="mt-4">{message}</p>}
    {data && counts && <div className="mt-6">
      <h2>Import preview</h2>
      <p>{counts.ready} ready · {counts.existing} existing · {counts.held} held for review</p>
      <button className="my-2" aria-pressed={heldOnly} onClick={() => { setHeldOnly(!heldOnly); setPage(0); }}>{heldOnly ? "Show all rows" : "Show held rows"}</button>
      <ol className="divide-y divide-stone-200">{rows.slice(page * pageSize, (page + 1) * pageSize).map(row => <li key={row.row} className="break-words py-2">
        <strong>Row {row.row} · {row.decision}</strong> · {row.name || row.globalId || row.sourceId}
        <p>Source ID {row.sourceId || "—"} · Global ID {row.globalId || "—"} · {row.status || "Missing status"}</p>
        {row.issues.length > 0 && <p>{row.issues.map(issue => issueLabels[issue]).join(". ")}</p>}
      </li>)}</ol>
      {rows.length > pageSize && <div className="my-2 flex gap-2">
        <button disabled={!page} onClick={() => setPage(p => p - 1)}>Previous rows</button>
        <button disabled={(page + 1) * pageSize >= rows.length} onClick={() => setPage(p => p + 1)}>Next rows</button>
      </div>}
      {!data.completed && (counts.ready > 0 || data.progress > 0) &&
        <button className="primary mt-3" disabled={busy} onClick={() => void confirm()}>{data.progress ? "Resume import" : "Import verified rows"}</button>}
      {counts.held > 0 && <p className="mt-3">Correct held rows with the source owner, then preview the corrected CSV.</p>}
    </div>}
  </section>;
}
