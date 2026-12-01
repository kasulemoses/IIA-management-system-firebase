"use client";

import { useEffect, useState, type FormEvent } from "react";
import type { User } from "firebase/auth";
import { staffRoles, type StaffRole } from "@/features/access/model";
import { formatKampalaDate, kampalaToday } from "@/lib/format/dates";
import { getStaff, giveAccess, removeAccess } from "./access-actions";

type Staff = Extract<Awaited<ReturnType<typeof getStaff>>, { ok: true }>["value"];
const roleIds = Object.keys(staffRoles) as StaffRole[];

export function StaffAccessWorkspace({ user }: { user: User }) {
  const [staff, setStaff] = useState<Staff>();
  const [refresh, setRefresh] = useState(0);
  const [role, setRole] = useState<StaffRole>("eventsOfficer");
  const [temporary, setTemporary] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [setupLink, setSetupLink] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    void user.getIdToken().then(getStaff).then(r => {
      if (!current) return;
      if (r.ok) setStaff(r.value); else setError(r.message);
    }).catch(() => { if (current) setError("Could not load staff access. Try again."); });
    return () => { current = false; };
  }, [user, refresh]);

  async function grant(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    setBusy(true); setError(""); setNotice(""); setSetupLink(null);
    try {
      const r = await giveAccess(await user.getIdToken(), {
        email: String(form.get("email")), role, until: temporary ? String(form.get("until")) : null,
      });
      if (!r.ok) { setError(r.message); return; }
      setNotice(`${r.value.email} now has ${staffRoles[r.value.role].label} access.`);
      setSetupLink(r.value.setupLink);
      formElement.reset(); setTemporary(false);
      setRefresh(n => n + 1);
    } catch { setError("Could not confirm the change. Reload the staff list to check."); }
    finally { setBusy(false); }
  }

  async function revoke(uid: string, email: string, revoked: StaffRole) {
    if (!window.confirm(`Remove ${staffRoles[revoked].label} access from ${email}?`)) return;
    setBusy(true); setError(""); setNotice(""); setSetupLink(null);
    try {
      const r = await removeAccess(await user.getIdToken(), uid, revoked);
      if (!r.ok) { setError(r.message); return; }
      setNotice(`Removed ${staffRoles[revoked].label} access from ${email}.`);
      setRefresh(n => n + 1);
    } catch { setError("Could not confirm the change. Reload the staff list to check."); }
    finally { setBusy(false); }
  }

  return <>
    <h1>Staff access</h1>
    <section className="panel" aria-labelledby="grant-heading">
      <h2 id="grant-heading">Give access</h2>
      <p className="mb-4">Each person signs in with their own named account. Use an end date to delegate access for a set period.</p>
      <form onSubmit={grant}>
        <fieldset disabled={busy} className="grid gap-4">
          <label>Staff email<input name="email" type="email" required maxLength={254} autoComplete="off" /></label>
          <label>Role<select value={role} onChange={e => setRole(e.target.value as StaffRole)} aria-describedby="role-summary">
            {roleIds.map(id => <option key={id} value={id}>{staffRoles[id].label}</option>)}
          </select></label>
          <small id="role-summary">{staffRoles[role].summary}</small>
          <fieldset className="grid gap-2">
            <legend className="mb-1 font-semibold">Access period</legend>
            <label className="choice"><input type="radio" name="period" checked={!temporary} onChange={() => setTemporary(false)} /> No end date</label>
            <label className="choice"><input type="radio" name="period" checked={temporary} onChange={() => setTemporary(true)} /> Until a date</label>
            {temporary && <label>Last day of access (Kampala)<input name="until" type="date" required min={kampalaToday()} /></label>}
          </fieldset>
          <div><button className="primary">Give access</button></div>
        </fieldset>
      </form>
      {error && <p role="alert" className="mt-4">{error}</p>}
      {notice && <p role="status" className="mt-4">{notice}</p>}
      {setupLink && <div className="notice mt-4">
        <p className="font-semibold">New account created</p>
        <p>Send this one-time password setup link to the staff member through a trusted channel. It is shown only once.</p>
        <input readOnly value={setupLink} aria-label="Password setup link" onFocus={e => e.target.select()} />
      </div>}
    </section>

    <section className="mt-8" aria-labelledby="staff-heading">
      <h2 id="staff-heading">Current staff</h2>
      {!staff && !error && <p role="status">Loading staff…</p>}
      {staff && staff.length === 0 && <p>No staff have been given access yet.</p>}
      {staff && staff.length > 0 && <ul className="panel divide-y divide-stone-200">{staff.map(member =>
        <li key={member.uid} className="py-4 first:pt-0 last:pb-0">
          <p className="break-words font-semibold">{member.email ?? member.uid}</p>
          <ul className="mt-2 grid gap-2">{member.roles.map(grant =>
            <li key={grant.role} className="flex flex-wrap items-center justify-between gap-2">
              <span>
                {staffRoles[grant.role].label} · {grant.expiresAt
                  ? `${grant.active ? "Until" : "Ended"} ${formatKampalaDate(grant.expiresAt)}`
                  : "No end date"}
                {grant.grantedBy && <span className="block text-sm text-stone-600">Given by {grant.grantedBy}</span>}
              </span>
              <button disabled={busy} onClick={() => void revoke(member.uid, member.email ?? member.uid, grant.role)}
                aria-label={`Remove ${staffRoles[grant.role].label} access from ${member.email ?? member.uid}`}>Remove</button>
            </li>)}</ul>
        </li>)}</ul>}
    </section>
  </>;
}
