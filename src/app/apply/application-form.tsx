"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import type { User } from "firebase/auth";
import {
  applicantCanEdit, applicationCategories, declarations, documentKinds, genders, missingDocuments, submissionProblems,
  type ApplicationFields, type DocumentKind,
} from "@/features/applications/model";
import { formatUgx } from "@/features/events/event-time";
import { formatKampalaDate, formatKampalaDateTime, kampalaToday } from "@/lib/format/dates";
import { getMyApplication, removeMyDocument, saveMyApplication, submitMyApplication, uploadMyDocument } from "./actions";

type Application = Extract<Awaited<ReturnType<typeof getMyApplication>>, { ok: true }>["value"];
type Text = { [K in keyof ApplicationFields]: ApplicationFields[K] extends string ? K : never }[keyof ApplicationFields];
type Flag = { [K in keyof ApplicationFields]: ApplicationFields[K] extends boolean ? K : never }[keyof ApplicationFields];

const sizeLabel = (bytes: number) => bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;

export function ApplicationHome({ user, onSignOut }: { user: User; onSignOut: () => void }) {
  const [application, setApplication] = useState<Application>();
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    void user.getIdToken().then(getMyApplication).then(r => {
      if (!current) return;
      if (r.ok) { setApplication(r.value); setError(""); } else setError(r.message);
    }).catch(() => { if (current) setError("Could not load your application. Check your connection and try again."); });
    return () => { current = false; };
  }, [user, attempt]);

  const bar = <div className="card mx-auto mb-8 flex max-w-3xl flex-wrap items-center justify-between gap-3 px-5 py-3">
    <p className="min-w-0 text-sm text-slate-600">Signed in as <span className="block break-words font-medium text-slate-900">{user.email}</span></p>
    <button className="btn btn-sm" onClick={onSignOut}>Sign out</button>
  </div>;
  if (error) return <>{bar}<p role="alert">{error} <button className="btn btn-sm" onClick={() => setAttempt(a => a + 1)}>Retry</button></p></>;
  if (!application) return <>{bar}<p role="status">Loading your application…</p></>;
  return <>{bar}{applicantCanEdit(application.state)
    ? <ApplicationForm user={user} initial={application} onSubmitted={() => setAttempt(a => a + 1)} />
    : <Submitted application={application} />}</>;
}

function Submitted({ application }: { application: Application }) {
  const paid = application.invoice?.status === "paid";
  if (application.state === "approved") {
    return <section className="card mx-auto max-w-2xl border-t-4 border-t-emerald-600 p-6 sm:p-10" aria-labelledby="outcome-heading">
      <p className="text-sm font-semibold uppercase tracking-wider text-brand-700">Membership application</p>
      <h1 id="outcome-heading" className="mt-1 text-2xl font-semibold tracking-tight">Welcome to IIA Uganda</h1>
      <p className="mt-3">Congratulations, {application.fields.fullName}. Your application has been approved.</p>
      {application.localId && <p className="mt-3">Your IIA Uganda reference is <strong>{application.localId}</strong>.</p>}
      <p className="mt-3">We will register you with IIA Global, which issues your IIA membership number, and email it to you.</p>
      <p className="mt-3">Your first annual subscription is billed separately from the joining fee. Pay it from the member portal.</p>
      <a className="btn btn-primary mt-6" href="/portal">Go to the member portal</a>
    </section>;
  }
  if (application.state === "rejected") {
    return <section className="card mx-auto max-w-2xl border-t-4 border-t-slate-400 p-6 sm:p-10" aria-labelledby="outcome-heading">
      <p className="text-sm font-semibold uppercase tracking-wider text-brand-700">Membership application</p>
      <h1 id="outcome-heading" className="mt-1 text-2xl font-semibold tracking-tight">Application not approved</h1>
      <p className="mt-3">Thank you for applying, {application.fields.fullName}. We are unable to approve your application at this time.</p>
      {application.rejectionReason && <blockquote className="mt-4 whitespace-pre-line rounded-xl border border-slate-200 bg-slate-50 p-4">{application.rejectionReason}</blockquote>}
      <p className="mt-4">If you have questions, please contact the Membership office.</p>
    </section>;
  }
  return <section className="card mx-auto max-w-2xl border-t-4 border-t-emerald-600 p-6 sm:p-10" aria-labelledby="submitted-heading">
    <p className="text-sm font-semibold uppercase tracking-wider text-brand-700">Membership application</p>
    <h1 id="submitted-heading" className="mt-1 text-2xl font-semibold tracking-tight">Application submitted</h1>
    <p className="mt-3">Thank you, {application.fields.fullName}. We received your application
      {application.submittedAt ? ` on ${formatKampalaDate(application.submittedAt)}` : ""}. It is being reviewed.</p>
    {application.invoice && <div className="mt-6 rounded-xl border border-slate-200 bg-slate-50 p-4">
      <p className="font-semibold">Joining fee: {formatUgx(application.invoice.amountUgx)}</p>
      <p className="mt-1">Invoice {application.invoice.number} · {paid ? "Paid" : "Awaiting payment"}</p>
      {!paid && <p className="mt-1 text-sm text-slate-600">Please quote the invoice number when you pay. Your application can be approved once the fee is paid.</p>}
      <a className="btn btn-primary mt-4" href={application.invoice.path}>View and print your invoice</a>
    </div>}
    <h2 className="mt-8 text-lg font-semibold">What happens next</h2>
    <ol className="mt-2 list-decimal space-y-1 pl-5">
      <li>The Membership office reviews your application, aiming to finish within 7 days.</li>
      <li>If anything is missing, we email you and you can correct it here.</li>
      <li>We email you the decision.</li>
    </ol>
  </section>;
}

function ApplicationForm({ user, initial, onSubmitted }: { user: User; initial: Application; onSubmitted: () => void }) {
  const [fields, setFields] = useState(initial.fields);
  const [documents, setDocuments] = useState(initial.documents);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [problems, setProblems] = useState<string[]>([]);
  const problemsRef = useRef<HTMLDivElement>(null);
  const returned = initial.state === "returned";

  const text = (key: Text) => ({
    value: fields[key], name: key,
    onChange: (e: { target: { value: string } }) => { setFields(f => ({ ...f, [key]: e.target.value })); setDirty(true); setMessage(""); setProblems([]); },
  });
  const flag = (key: Flag) => ({
    checked: fields[key], name: key,
    onChange: (e: { target: { checked: boolean } }) => { setFields(f => ({ ...f, [key]: e.target.checked })); setDirty(true); setMessage(""); setProblems([]); },
  });

  async function save(): Promise<boolean> {
    const r = await saveMyApplication(await user.getIdToken(), fields);
    if (!r.ok) { setProblems([r.message]); return false; }
    setDirty(false);
    return true;
  }

  async function saveForLater() {
    setBusy(true); setProblems([]);
    try { if (await save()) setMessage(`Saved at ${formatKampalaDateTime(new Date())}. Ask for a new link from this page to come back.`); }
    catch { setProblems(["Could not save. Check your connection and try again."]); }
    finally { setBusy(false); }
  }

  async function submit() {
    const found = [...submissionProblems(fields, kampalaToday()),
      ...missingDocuments(documents).map(kind => `Upload your ${documentKinds[kind].label.toLowerCase()}.`)];
    setMessage("");
    if (found.length) { setProblems(found); requestAnimationFrame(() => problemsRef.current?.focus()); return; }
    setBusy(true); setProblems([]);
    try {
      if (!(await save())) return;
      const r = await submitMyApplication(await user.getIdToken());
      if (r.ok) onSubmitted();
      else { setProblems([r.message]); requestAnimationFrame(() => problemsRef.current?.focus()); }
    } catch { setProblems(["Could not submit. Check your connection and try again."]); }
    finally { setBusy(false); }
  }

  return <div className="registration mx-auto grid max-w-3xl gap-8">
    <header>
      <p className="text-sm font-semibold uppercase tracking-wider text-brand-700">Membership application</p>
      <h1 className="mt-1 text-3xl font-semibold tracking-tight">Apply for IIA Uganda membership</h1>
      {returned && <div role="note" aria-label="Correction requested" className="mt-4 rounded-xl border border-amber-300 bg-amber-50 p-4">
        <p className="font-semibold">The Membership office has asked you to correct your application:</p>
        <p className="mt-2 whitespace-pre-line">{initial.returnNote}</p>
        <p className="mt-2 text-sm text-slate-700">Make the changes below and resubmit. Your invoice {initial.invoice?.number} stays the same.</p>
      </div>}
      <p className="mt-2 text-slate-700">Fields marked <span aria-hidden="true">*</span><span className="sr-only">required</span> are needed to submit.
        You can save and come back at any time.</p>
      {returned ? null : initial.feeUgx !== null
        ? <p className="mt-2 text-slate-700">The joining fee of <strong>{formatUgx(initial.feeUgx)}</strong> is invoiced when you submit.</p>
        : <p className="notice mt-3 rounded-xl border border-amber-300 bg-amber-50 p-4">Online applications open soon. You can prepare and save your application now.</p>}
    </header>

    <fieldset disabled={busy} className="grid gap-8">
      <Section title="Membership">
        <label>Membership category *<select {...text("category")} required>
          {Object.entries(applicationCategories).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
        <div className="grid gap-4 sm:grid-cols-2 sm:items-end">
          <label><span>Previous IIA Uganda membership number <small>(returning members)</small></span>
            <input {...text("previousMemberNumber")} disabled={fields.forgotMemberNumber} /></label>
          <label><span>IIA Global or CIA candidate ID <small>(if any)</small></span><input {...text("globalId")} /></label>
        </div>
        <label className="choice"><input type="checkbox" {...flag("forgotMemberNumber")} /> I was a member before but have forgotten my number</label>
      </Section>

      <Section title="About you">
        <div className="grid gap-4 sm:grid-cols-[8rem_minmax(0,1fr)]">
          <label>Title *<input {...text("title")} list="titles" autoComplete="honorific-prefix" required /></label>
          <label>Full legal name *<input {...text("fullName")} autoComplete="name" required /></label>
        </div>
        <datalist id="titles">{["Mr", "Ms", "Mrs", "Dr", "Prof"].map(t => <option key={t} value={t} />)}</datalist>
        <div className="grid gap-4 sm:grid-cols-2">
          <label>Date of birth *<input type="date" {...text("dateOfBirth")} autoComplete="bday" required /></label>
          <label><span>Gender <small>(optional)</small></span><select {...text("gender")}>
            <option value="">Choose…</option>
            {Object.entries(genders).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select></label>
          <label>Nationality *<input {...text("nationality")} required /></label>
          <label>National ID or passport number *<input {...text("idNumber")} required /></label>
          <label>Mobile phone *<input type="tel" {...text("phone")} autoComplete="tel" required /></label>
          <label><span>Alternative phone <small>(optional)</small></span><input type="tel" {...text("alternativePhone")} /></label>
        </div>
        <label>Physical address, district or city *<input {...text("address")} autoComplete="street-address" required /></label>
        <p className="text-sm text-slate-600">Email: <strong className="break-words">{initial.email}</strong> (used for your account and notices)</p>
      </Section>

      <Section title="Work">
        <div className="grid gap-4 sm:grid-cols-2">
          <label>Employer or organisation *<input {...text("employer")} autoComplete="organization" required /></label>
          <label>Job title *<input {...text("jobTitle")} autoComplete="organization-title" required /></label>
          <label><span>Sector or industry <small>(optional)</small></span><input {...text("sector")} /></label>
          <label><span>Years of audit, risk or control experience *</span>
            <input type="number" min={0} max={60} inputMode="numeric" {...text("experienceYears")} required /></label>
        </div>
      </Section>

      <Section title="Education and qualifications">
        <div className="grid gap-4 sm:grid-cols-2">
          <label>Highest academic qualification *<input {...text("qualification")} required /></label>
          <label>Institution *<input {...text("institution")} required /></label>
          <label>Year completed *<input inputMode="numeric" maxLength={4} {...text("graduationYear")} required /></label>
        </div>
        <label><span>Professional qualifications <small>(for example CIA, CPA, ACCA, CISA)</small></span><textarea rows={2} {...text("professionalQualifications")} /></label>
        <label><span>Other professional body memberships <small>(optional)</small></span><textarea rows={2} {...text("otherBodies")} /></label>
      </Section>

      <Section title="Supervisor reference" note="One reference from your current or recent supervisor.">
        <div className="grid gap-4 sm:grid-cols-2">
          <label>Supervisor&apos;s name *<input {...text("refereeName")} required /></label>
          <label>Position *<input {...text("refereePosition")} required /></label>
          <label>Organisation *<input {...text("refereeOrganisation")} required /></label>
          <label>Email *<input type="email" {...text("refereeEmail")} required /></label>
          <label>Phone *<input type="tel" {...text("refereePhone")} required /></label>
        </div>
      </Section>
    </fieldset>

    <Section title="Documents" note="Uploaded files are saved straight away and seen only by IIA Uganda staff.">
      <ul className="grid gap-3">{(Object.keys(documentKinds) as DocumentKind[]).map(kind =>
        <DocumentSlot key={kind} user={user} kind={kind} uploaded={documents[kind] ?? null} disabled={busy}
          onChange={doc => setDocuments(d => { const next = { ...d }; if (doc) next[kind] = doc; else delete next[kind]; return next; })} />)}
      </ul>
    </Section>

    <fieldset disabled={busy} className="grid gap-8">
      <Section title="Declarations">
        <fieldset className="grid gap-2">
          <legend className="mb-1 font-semibold">Have you been disciplined by a professional body or convicted of a criminal offence? *</legend>
          <label className="choice"><input type="radio" name="hasDisciplinaryRecord" value="no" checked={fields.hasDisciplinaryRecord === "no"}
            onChange={() => { setFields(f => ({ ...f, hasDisciplinaryRecord: "no" })); setDirty(true); }} /> No</label>
          <label className="choice"><input type="radio" name="hasDisciplinaryRecord" value="yes" checked={fields.hasDisciplinaryRecord === "yes"}
            onChange={() => { setFields(f => ({ ...f, hasDisciplinaryRecord: "yes" })); setDirty(true); }} /> Yes</label>
        </fieldset>
        {fields.hasDisciplinaryRecord === "yes" && <label>Details *<textarea rows={3} {...text("disciplinaryDetails")} required /></label>}
        {(Object.keys(declarations) as (keyof typeof declarations)[]).map(key =>
          <label key={key} className="choice !items-start"><input type="checkbox" className="mt-1" {...flag(key)} /> <span>{declarations[key]} *</span></label>)}
        <label className="choice !items-start"><input type="checkbox" className="mt-1" {...flag("newsletter")} /> <span>Send me the IIA Uganda newsletter (optional).</span></label>
      </Section>
    </fieldset>

    <div className="grid gap-4">
      {problems.length > 0 && <div ref={problemsRef} tabIndex={-1} role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-red-800">
        <p className="font-semibold">{problems.length === 1 ? "One thing needs attention:" : `${problems.length} things need attention:`}</p>
        <ul className="mt-2 list-disc space-y-1 pl-5">{problems.map(p => <li key={p}>{p}</li>)}</ul>
      </div>}
      {message && <p role="status" className="font-semibold text-brand-900">{message}</p>}
      <div className="flex flex-wrap gap-3">
        <button className="btn btn-primary py-3" disabled={busy || (!returned && initial.feeUgx === null)} onClick={() => void submit()}>
          {busy ? "Working…" : returned ? "Resubmit application" : "Submit application"}</button>
        <button className="btn py-3" disabled={busy} onClick={() => void saveForLater()}>Save and continue later</button>
      </div>
      {dirty && <p className="text-sm text-slate-600">You have unsaved changes.</p>}
    </div>
  </div>;
}

function Section({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  const id = "section-" + title.toLowerCase().replace(/[^a-z]+/g, "-");
  return <section aria-labelledby={id} className="card grid gap-4 p-5 sm:p-8">
    <div>
      <h2 id={id} className="text-lg font-semibold">{title}</h2>
      {note && <p className="mt-1 text-sm text-slate-600">{note}</p>}
    </div>
    {children}
  </section>;
}

type Uploaded = NonNullable<Application["documents"][DocumentKind]>;

function DocumentSlot({ user, kind, uploaded, disabled, onChange }: {
  user: User; kind: DocumentKind; uploaded: Uploaded | null; disabled: boolean; onChange: (doc: Uploaded | null) => void;
}) {
  const rule = documentKinds[kind];
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const inputId = `document-${kind}`;

  async function upload(file: File | undefined) {
    if (!file) return;
    setError("");
    if (file.size > rule.maxBytes) { setError(`This file is too large (${rule.accept}).`); return; }
    setBusy(true);
    try {
      const form = new FormData();
      form.set("kind", kind);
      form.set("file", file);
      const r = await uploadMyDocument(await user.getIdToken(), form);
      if (r.ok) onChange({ name: r.value.name, size: r.value.size, uploadedAt: new Date().toISOString() }); else setError(r.message);
    } catch { setError("The upload did not finish. Check your connection and try again."); }
    finally { setBusy(false); if (input.current) input.current.value = ""; }
  }

  async function remove() {
    setBusy(true); setError("");
    try {
      const r = await removeMyDocument(await user.getIdToken(), kind);
      if (r.ok) onChange(null); else setError(r.message);
    } catch { setError("Could not remove the file. Try again."); }
    finally { setBusy(false); }
  }

  return <li className="rounded-xl border border-slate-200 bg-white p-4" aria-label={rule.label}>
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0 flex-1">
        <label htmlFor={inputId} className="!block">{rule.label}{rule.required ? " *" : <small> (optional)</small>}</label>
        <p className="text-sm text-slate-600">{rule.accept}</p>
        {uploaded && <p className="mt-1 break-words text-sm font-medium text-emerald-800">✓ {uploaded.name} · {sizeLabel(uploaded.size)}</p>}
      </div>
      {uploaded && <button className="btn btn-sm shrink-0" disabled={disabled || busy} onClick={() => void remove()}>Remove</button>}
    </div>
    <input id={inputId} ref={input} type="file" accept={rule.types.join(",")} className="mt-3 w-full text-sm"
      disabled={disabled || busy} onChange={e => void upload(e.target.files?.[0])} />
    {busy && <p role="status" className="mt-2 text-sm">Uploading…</p>}
    {error && <p role="alert" className="mt-2 text-sm font-semibold text-red-700">{error}</p>}
  </li>;
}
