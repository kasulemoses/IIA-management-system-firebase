"use client";

import { useState, type FormEvent } from "react";
import type { User } from "firebase/auth";
import {
  exceptionStateLabels, issueLabels, mapStatus, memberLimits, memberStatuses, sources, type MemberFields, type MemberStatus,
} from "@/features/members/model";
import { formatKampalaDateTime } from "@/lib/format/dates";
import { approveFix, dismissRow, getExceptions, proposeFix, rejectFix } from "./member-actions";

export type ReviewOverview = Extract<Awaited<ReturnType<typeof getExceptions>>, { ok: true }>["value"];
type Row = ReviewOverview["open"][number];

const fieldLabels: [keyof MemberFields, string][] = [
  ["name", "Full name"], ["globalId", "Global ID"], ["sourceId", "Source record ID"], ["status", "Status"], ["email", "Email"],
  ["phone", "Phone"], ["organisation", "Organisation"], ["category", "Category"], ["paidThrough", "Paid through"],
];

function Fields({ fields, compare }: { fields: MemberFields; compare?: MemberFields }) {
  return <dl className="member-fields">{fieldLabels.map(([key, label]) => {
    const changed = compare && (compare[key] ?? "").trim() !== (fields[key] ?? "").trim();
    return <div key={key} className={changed ? "changed" : undefined}>
      <dt>{label}{changed && <span className="sr-only"> (changed)</span>}</dt>
      <dd>{fields[key]?.trim() || "—"}</dd>
    </div>;
  })}</dl>;
}

/** Rows set aside by imports, corrections awaiting a second person, and recent outcomes. */
export function MemberReview({ user, overview, onChanged }: { user: User; overview: ReviewOverview; onChanged: (message: string) => void }) {
  const { open, pending, settled } = overview;
  return <section className="panel mt-6" aria-labelledby="review-heading">
    <h2 id="review-heading">Rows to review ({open.length})</h2>
    <p className="mb-4">Import rows with problems wait here. {overview.canCorrect
      ? "Correct a row and send it for approval, or leave it out with a reason."
      : "The Membership officer corrects these; corrections come to you for approval."}</p>
    {open.length === 0 ? <p>No rows are waiting for review.</p> :
      <ul className="grid gap-3">{open.map(row => <OpenRow key={row.id} user={user} row={row} canCorrect={overview.canCorrect} onChanged={onChanged} />)}</ul>}

    <h3 className="section-title mt-8" id="pending-heading">Corrections awaiting approval ({pending.length})</h3>
    {pending.length === 0 ? <p>No corrections are awaiting approval.</p> :
      <ul className="grid gap-3" aria-labelledby="pending-heading">{pending.map(row =>
        <PendingRow key={row.id} user={user} row={row} canDecide={overview.canApprove && row.proposal?.byUid !== overview.me}
          mine={row.proposal?.byUid === overview.me} onChanged={onChanged} />)}</ul>}

    {settled.length > 0 && <>
      <h3 className="section-title mt-8">Recently settled</h3>
      <ul className="divide-y divide-stone-200">{settled.map(row => <li key={row.id} className="break-words py-2">
        <span className="tag">{exceptionStateLabels[row.state]}</span> {row.proposal?.fields.name || row.fields.name || row.fields.sourceId}
        <span className="block text-sm text-stone-600">{sources[row.source]} row {row.row} · by {row.decidedBy}
          {row.decidedAt && <> · {formatKampalaDateTime(row.decidedAt)}</>}{row.reason && <> · {row.reason}</>}</span>
      </li>)}</ul>
    </>}
  </section>;
}

function RowHeading({ row }: { row: Row }) {
  return <p className="font-semibold break-words">{row.fields.name || row.fields.globalId || row.fields.sourceId || "Unnamed row"}
    <span className="block text-sm font-normal text-stone-600">{sources[row.source]} file, row {row.row}</span></p>;
}

function OpenRow({ user, row, canCorrect, onChanged }: { user: User; row: Row; canCorrect: boolean; onChanged: (message: string) => void }) {
  const [mode, setMode] = useState<"view" | "correct" | "dismiss">("view");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function run(work: (token: string) => Promise<{ ok: boolean; message?: string }>, done: string) {
    setBusy(true); setError("");
    try {
      const r = await work(await user.getIdToken());
      if (r.ok) onChanged(done); else setError(r.message!);
    } catch { setError("The request failed. Try again."); }
    finally { setBusy(false); }
  }

  function correct(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const fields = Object.fromEntries(fieldLabels.map(([key]) => [key, String(form.get(key) ?? "")])) as unknown as MemberFields;
    void run(token => proposeFix(token, row.id, fields), `Correction for row ${row.row} sent for approval.`);
  }

  function dismiss(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const reason = String(new FormData(event.currentTarget).get("reason") ?? "");
    void run(token => dismissRow(token, row.id, reason), `Row ${row.row} was left out of the register.`);
  }

  const mapped: MemberStatus | "" = mapStatus(row.fields.status) ?? "";
  return <li className="panel flagged" aria-label={`Row ${row.row}: ${row.fields.name || row.fields.sourceId}`}>
    <RowHeading row={row} />
    <p className="mt-2"><strong>Problems:</strong> {row.issues.map(i => issueLabels[i] ?? i).join("; ")}</p>
    {row.lastRejection && <p className="notice mt-2">Correction sent back by {row.lastRejection.by}: {row.lastRejection.reason}</p>}
    {mode !== "correct" && <Fields fields={row.fields} />}
    {error && <p role="alert" className="mt-3">{error}</p>}

    {mode === "correct" && <form onSubmit={correct} className="mt-4 grid gap-4">
      <fieldset disabled={busy} className="grid gap-4 sm:grid-cols-2">
        <legend className="sr-only">Corrected details</legend>
        <label>Full name<input name="name" defaultValue={row.fields.name} maxLength={memberLimits.name} /></label>
        <label>Global ID<input name="globalId" defaultValue={row.fields.globalId} maxLength={memberLimits.id} aria-describedby={`global-${row.id}`} />
          <small id={`global-${row.id}`}>Leave empty only for someone still awaiting IIA Global registration.</small></label>
        <label>Source record ID<input name="sourceId" required defaultValue={row.fields.sourceId} maxLength={memberLimits.id} /></label>
        <label>Status<select name="status" required defaultValue={mapped}>
          <option value="" disabled>Choose a status{row.fields.status ? ` (file says "${row.fields.status}")` : ""}</option>
          {(Object.keys(memberStatuses) as MemberStatus[]).map(s => <option key={s} value={s}>{memberStatuses[s]}</option>)}
        </select></label>
        <label>Email<input name="email" type="email" defaultValue={row.fields.email} maxLength={memberLimits.email} /></label>
        <label>Phone<input name="phone" type="tel" defaultValue={row.fields.phone} maxLength={memberLimits.phone} /></label>
        <label>Organisation<input name="organisation" defaultValue={row.fields.organisation} maxLength={memberLimits.organisation} /></label>
        <label>Category<input name="category" defaultValue={row.fields.category} maxLength={memberLimits.category} /></label>
        <label>Paid through<input name="paidThrough" type="date" defaultValue={/^\d{4}-\d{2}-\d{2}$/.test(row.fields.paidThrough) ? row.fields.paidThrough : ""} /></label>
      </fieldset>
      <div className="flex flex-wrap gap-2">
        <button type="submit" className="primary" disabled={busy}>Send correction for approval</button>
        <button type="button" disabled={busy} onClick={() => setMode("view")}>Cancel</button>
      </div>
    </form>}

    {mode === "dismiss" && <form onSubmit={dismiss} className="mt-4 grid gap-3">
      <label>Reason for leaving this row out<textarea name="reason" required maxLength={500} rows={2} disabled={busy} /></label>
      <div className="flex flex-wrap gap-2">
        <button type="submit" className="primary" disabled={busy}>Leave out of register</button>
        <button type="button" disabled={busy} onClick={() => setMode("view")}>Cancel</button>
      </div>
    </form>}

    {mode === "view" && canCorrect && <div className="mt-4 flex flex-wrap gap-2">
      <button onClick={() => setMode("correct")}>Correct row</button>
      <button onClick={() => setMode("dismiss")}>Leave out</button>
    </div>}
  </li>;
}

function PendingRow({ user, row, canDecide, mine, onChanged }: {
  user: User; row: Row; canDecide: boolean; mine: boolean; onChanged: (message: string) => void;
}) {
  const [rejecting, setRejecting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const proposal = row.proposal!;

  async function approve() {
    setBusy(true); setError("");
    try {
      const r = await approveFix(await user.getIdToken(), row.id);
      if (r.ok) onChanged(`${proposal.fields.name || proposal.fields.sourceId} is now in the register.`); else setError(r.message);
    } catch { setError("The request failed. Try again."); }
    finally { setBusy(false); }
  }

  async function reject(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const reason = String(new FormData(event.currentTarget).get("reason") ?? "");
    setBusy(true); setError("");
    try {
      const r = await rejectFix(await user.getIdToken(), row.id, reason);
      if (r.ok) onChanged(`The correction for row ${row.row} was sent back.`); else setError(r.message);
    } catch { setError("The request failed. Try again."); }
    finally { setBusy(false); }
  }

  return <li className="panel" aria-label={`Correction for row ${row.row}: ${proposal.fields.name || proposal.fields.sourceId}`}>
    <RowHeading row={row} />
    <p className="mt-1 text-sm">Proposed by {proposal.by}{proposal.at && <> · {formatKampalaDateTime(proposal.at)}</>}.
      Originally held because: {row.issues.map(i => issueLabels[i] ?? i).join("; ")}.</p>
    <p className="mt-3 text-sm font-semibold">Corrected details <span className="font-normal">(changes highlighted)</span></p>
    <Fields fields={{ ...proposal.fields, status: memberStatuses[proposal.fields.status as MemberStatus] ?? proposal.fields.status }}
      compare={{ ...row.fields, status: memberStatuses[mapStatus(row.fields.status) as MemberStatus] ?? row.fields.status }} />
    {error && <p role="alert" className="mt-3">{error}</p>}
    {mine && <p className="mt-3">Waiting for a second person to approve.</p>}
    {canDecide && !rejecting && <div className="mt-4 flex flex-wrap gap-2">
      <button className="primary" disabled={busy} onClick={() => void approve()}>Approve correction</button>
      <button disabled={busy} onClick={() => setRejecting(true)}>Send back</button>
    </div>}
    {canDecide && rejecting && <form onSubmit={reject} className="mt-4 grid gap-3">
      <label>Reason for sending back<textarea name="reason" required maxLength={500} rows={2} disabled={busy} /></label>
      <div className="flex flex-wrap gap-2">
        <button type="submit" className="primary" disabled={busy}>Confirm send back</button>
        <button type="button" disabled={busy} onClick={() => setRejecting(false)}>Cancel</button>
      </div>
    </form>}
  </li>;
}
