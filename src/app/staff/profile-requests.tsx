"use client";

import { useEffect, useState, type FormEvent } from "react";
import type { User } from "firebase/auth";
import { profileLabels, requestStateLabels, reviewedFields } from "@/features/portal/profile-model";
import { formatKampalaDateTime } from "@/lib/format/dates";
import { approveProfile, getProfileRequests, rejectProfile } from "./member-actions";

type Overview = Extract<Awaited<ReturnType<typeof getProfileRequests>>, { ok: true }>["value"];
type Request = Overview["pending"][number];

/** Name and email changes members asked for in the portal. The Membership officer decides them. */
export function ProfileRequests({ user, refresh, onChanged }: { user: User; refresh: number; onChanged: (message: string) => void }) {
  const [overview, setOverview] = useState<Overview>();
  const [error, setError] = useState("");

  useEffect(() => {
    let current = true;
    void user.getIdToken().then(getProfileRequests).then(r => {
      if (!current) return;
      if (r.ok) { setOverview(r.value); setError(""); } else setError(r.message);
    }).catch(() => { if (current) setError("Could not load profile change requests."); });
    return () => { current = false; };
  }, [user, refresh]);

  return <section className="panel mt-6" aria-labelledby="profile-requests-heading">
    <h2 id="profile-requests-heading">Profile change requests{overview && ` (${overview.pending.length})`}</h2>
    <p className="mb-4">Members change their phone and organisation themselves. A new name or email comes here first
      {overview?.canDecide ? "; approve it or turn it down with a reason the member will see." : "; the Membership officer decides these."}</p>
    {error && <p role="alert">{error}</p>}
    {!overview && !error && <p role="status">Loading…</p>}
    {overview && (overview.pending.length === 0
      ? <p>No profile changes are waiting for review.</p>
      : <ul className="grid gap-3">{overview.pending.map(r =>
        <PendingRequest key={r.memberId} user={user} request={r} canDecide={overview.canDecide} onChanged={onChanged} />)}</ul>)}
    {overview && overview.awaitingEmail > 0 && <p className="mt-3 text-sm text-stone-600">
      {overview.awaitingEmail} more {overview.awaitingEmail === 1 ? "request is" : "requests are"} waiting for the member to confirm a new email address.</p>}
    {overview && overview.recent.length > 0 && <>
      <h3 className="section-title mt-8">Recently settled</h3>
      <ul className="divide-y divide-stone-200">{overview.recent.map(r => <li key={r.memberId + r.decidedAt} className="break-words py-2">
        <span className="tag">{requestStateLabels[r.state]}</span> {r.memberName || r.current.email}
        <span className="block text-sm text-stone-600">by {r.decidedBy}{r.decidedAt && <> · {formatKampalaDateTime(r.decidedAt)}</>}
          {r.reason && <> · {r.reason}</>}</span>
      </li>)}</ul>
    </>}
  </section>;
}

function PendingRequest({ user, request, canDecide, onChanged }: {
  user: User; request: Request; canDecide: boolean; onChanged: (message: string) => void;
}) {
  const [rejecting, setRejecting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const name = request.memberName || request.current.email;

  async function approve() {
    setBusy(true); setError("");
    try {
      const r = await approveProfile(await user.getIdToken(), request.memberId);
      if (r.ok) onChanged(`${request.changes.name ?? name}'s record has been updated.`); else setError(r.message);
    } catch { setError("The request failed. Try again."); }
    finally { setBusy(false); }
  }

  async function reject(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const reason = String(new FormData(event.currentTarget).get("reason") ?? "");
    setBusy(true); setError("");
    try {
      const r = await rejectProfile(await user.getIdToken(), request.memberId, reason);
      if (r.ok) onChanged(`${name}'s request was not approved; they have been emailed the reason.`); else setError(r.message);
    } catch { setError("The request failed. Try again."); }
    finally { setBusy(false); }
  }

  return <li className="panel" aria-label={`Profile change for ${name}`}>
    <p className="break-words font-semibold">{name}
      <span className="block text-sm font-normal text-stone-600">{request.globalId ? `Global ID ${request.globalId}` : "No Global ID yet"}
        {request.requestedAt && <> · requested {formatKampalaDateTime(request.requestedAt)}</>}</span></p>
    <dl className="member-fields mt-3">{reviewedFields.filter(key => request.changes[key] !== undefined).map(key =>
      <div key={key} className="changed">
        <dt>{profileLabels[key]}<span className="sr-only"> (changed)</span></dt>
        <dd><span className="line-through text-stone-500">{request.current[key] || "—"}</span> → {request.changes[key]}</dd>
      </div>)}</dl>
    {request.changes.email && <p className="mt-2 text-sm">The member confirmed the new email from its inbox.</p>}
    {error && <p role="alert" className="mt-3">{error}</p>}
    {canDecide && !rejecting && <div className="mt-4 flex flex-wrap gap-2">
      <button className="primary" disabled={busy} onClick={() => void approve()}>Approve change</button>
      <button disabled={busy} onClick={() => setRejecting(true)}>Turn down</button>
    </div>}
    {canDecide && rejecting && <form onSubmit={reject} className="mt-4 grid gap-3">
      <label>Reason the member will see<textarea name="reason" required maxLength={500} rows={2} disabled={busy} /></label>
      <div className="flex flex-wrap gap-2">
        <button type="submit" className="primary" disabled={busy}>Confirm turn down</button>
        <button type="button" disabled={busy} onClick={() => setRejecting(false)}>Cancel</button>
      </div>
    </form>}
  </li>;
}
