"use client";

import { useState, type FormEvent } from "react";
import type { User } from "firebase/auth";
import { memberLimits } from "@/features/members/model";
import { profileLabels, type ProfileFields, type ReviewedField } from "@/features/portal/profile-model";
import { formatKampalaDateTime } from "@/lib/format/dates";
import { saveProfile, withdrawRequest, type getMyPortal } from "./actions";

type Portal = Extract<Awaited<ReturnType<typeof getMyPortal>>, { ok: true }>["value"];
type Request = NonNullable<Portal["request"]>;

const button = "rounded border border-teal-900 px-3 py-1.5 text-sm font-semibold text-teal-900 disabled:opacity-60";
const primary = "rounded bg-teal-900 px-4 py-2 font-semibold text-white disabled:opacity-60";

const describe = (changes: Request["changes"]) =>
  (Object.entries(changes) as [ReviewedField, string][]).map(([key, value]) => `${profileLabels[key].toLowerCase()} to ${value}`).join(" and ");

/** Shows a name or email change the member asked for: waiting, or recently turned down. */
export function RequestBanner({ user, request, onChanged }: { user: User; request: Request; onChanged: (message: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (request.state === "approved" || request.state === "cancelled") return null;

  async function withdraw() {
    setBusy(true); setError("");
    try {
      const r = await withdrawRequest(await user.getIdToken());
      if (r.ok) onChanged("Your change request was withdrawn."); else setError(r.message);
    } catch { setError("Could not withdraw the request. Try again."); }
    finally { setBusy(false); }
  }

  if (request.state === "rejected") {
    return <div role="note" aria-label="Change request" className="mt-6 rounded-lg border border-orange-300 bg-orange-50 p-5">
      <p className="font-semibold">Your request to change your {describe(request.changes)} was not approved.</p>
      {request.reason && <p className="mt-1">Reason: {request.reason}</p>}
      <p className="mt-1 text-sm text-stone-700">You can ask again from <strong>Edit details</strong>, or contact IIA Uganda.</p>
    </div>;
  }
  return <div role="note" aria-label="Change request" className="mt-6 rounded-lg border border-teal-700 bg-white p-5">
    <p className="break-words font-semibold">You asked to change your {describe(request.changes)}.</p>
    <p className="mt-1">{request.state === "awaitingEmail"
      ? <>Open the link we emailed to <strong className="break-words">{request.changes.email}</strong> to confirm the new address. The Membership officer then reviews the change.</>
      : "The Membership officer is reviewing it. We will email you when it is decided."}</p>
    {request.requestedAt && <p className="mt-1 text-sm text-stone-600">Requested {formatKampalaDateTime(request.requestedAt)}</p>}
    <button className={`${button} mt-3`} disabled={busy} onClick={() => void withdraw()}>Withdraw request</button>
    {error && <p role="alert" className="mt-2 font-semibold text-orange-800">{error}</p>}
  </div>;
}

/** The member's own form. Phone and organisation save at once; name and email go for review. */
export function ProfileEditor({ user, member, hasOpenRequest, onSaved }: {
  user: User; member: NonNullable<Portal["member"]>; hasOpenRequest: boolean; onSaved: (message: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  if (!editing) return <div className="mt-4 flex flex-wrap items-center gap-3">
    <button className={button} onClick={() => setEditing(true)}>Edit details</button>
    <p className="text-sm text-stone-600">Category, status, Global ID and paid-through date are kept by IIA Uganda. Contact them to correct these.</p>
  </div>;

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const fields: ProfileFields = {
      name: String(data.get("name") ?? ""), email: String(data.get("email") ?? ""),
      phone: String(data.get("phone") ?? ""), organisation: String(data.get("organisation") ?? ""),
    };
    setBusy(true); setError("");
    try {
      const r = await saveProfile(await user.getIdToken(), fields);
      if (!r.ok) { setError(r.message); return; }
      const parts: string[] = [];
      if (r.value.applied.length) parts.push(`Your ${r.value.applied.map(k => profileLabels[k].toLowerCase()).join(" and ")} ${r.value.applied.length > 1 ? "have" : "has"} been updated.`);
      if (r.value.confirmationSentTo) parts.push(`We sent a link to ${r.value.confirmationSentTo}. Open it to confirm the new address before it is reviewed.`);
      else if (r.value.review.length) parts.push("Your name change has been sent to the Membership officer for review.");
      setEditing(false);
      onSaved(parts.join(" "));
    } catch { setError("Could not save your details. Check your connection and try again."); }
    finally { setBusy(false); }
  }

  return <form onSubmit={save} className="registration mt-6 grid gap-4 border-t border-stone-200 pt-6" aria-label="Edit your details">
    <p className="text-sm text-stone-700">Phone and organisation change straight away. A new name or email is checked by the Membership officer first,
      because your name appears on certificates and your email is how you sign in.</p>
    <div className="grid gap-4 sm:grid-cols-2">
      <label>Full name<input name="name" required minLength={2} maxLength={memberLimits.name} defaultValue={member.name}
        autoComplete="name" readOnly={hasOpenRequest} disabled={busy} /></label>
      <label>Email<input name="email" type="email" required maxLength={memberLimits.email} defaultValue={member.email}
        autoComplete="email" readOnly={hasOpenRequest} disabled={busy} /></label>
      <label>Phone<input name="phone" type="tel" maxLength={memberLimits.phone} defaultValue={member.phone}
        autoComplete="tel" placeholder="+256 …" disabled={busy} /></label>
      <label>Organisation<input name="organisation" maxLength={memberLimits.organisation} defaultValue={member.organisation}
        autoComplete="organization" disabled={busy} /></label>
    </div>
    {hasOpenRequest && <p className="text-sm text-stone-700">Name and email are locked while your change request is waiting.</p>}
    {error && <p role="alert" className="font-semibold text-orange-800">{error}</p>}
    <div className="flex flex-wrap gap-3">
      <button className={primary} disabled={busy}>{busy ? "Saving…" : "Save changes"}</button>
      <button type="button" className={button} disabled={busy} onClick={() => { setEditing(false); setError(""); }}>Cancel</button>
    </div>
  </form>;
}
