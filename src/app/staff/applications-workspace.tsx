"use client";

import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import type { User } from "firebase/auth";
import { applicationStates, genders, reviewChecks, turnaroundDays, type ReviewCheck } from "@/features/applications/model";
import { formatUgx } from "@/features/events/event-time";
import { formatKampalaDate, formatKampalaDateTime } from "@/lib/format/dates";
import {
  approve, downloadGlobalExport, getApplication, getApplications, recommend, reject, returnToApplicant,
  saveApplicationReview, sendBack,
} from "./application-actions";

type Listing = Extract<Awaited<ReturnType<typeof getApplications>>, { ok: true }>["value"];
type Queue = Listing["queue"];
type Detail = Extract<Awaited<ReturnType<typeof getApplication>>, { ok: true }>["value"];

const queues: { id: Queue; label: string }[] = [
  { id: "review", label: "To review" },
  { id: "approval", label: "Awaiting approval" },
  { id: "returned", label: "Returned to applicant" },
  { id: "decided", label: "Decided (90 days)" },
];

const historyLabels: Record<string, string> = {
  submitted: "Submitted", resubmitted: "Resubmitted after correction", returned: "Returned to the applicant",
  recommended: "Recommended for approval", sentBack: "Sent back for review", approved: "Approved", rejected: "Not approved",
};

/** Online membership applications: the Membership office reviews them and Management decides (§3, §1). */
export function ApplicationsWorkspace({ user }: { user: User }) {
  const [queue, setQueue] = useState<Queue>("review");
  const [listing, setListing] = useState<Listing>();
  const [openId, setOpenId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    let current = true;
    void user.getIdToken().then(token => getApplications(token, queue)).then(r => {
      if (!current) return;
      if (r.ok) { setListing(r.value); setError(""); } else setError(r.message);
    }).catch(() => { if (current) setError("Could not load applications. Check your connection and try again."); });
    return () => { current = false; };
  }, [user, queue, refresh]);

  const done = (text: string) => { setMessage(text); setOpenId(null); setRefresh(n => n + 1); window.scrollTo({ top: 0 }); };

  return <div className="grid gap-6">
    <header>
      <h1 className="text-2xl font-semibold">Membership applications</h1>
      <p className="mt-1 text-slate-600">The Membership office checks each application and recommends it; Management then approves it once the
        joining fee is paid. Aim to decide within {turnaroundDays} days of submission.</p>
    </header>
    {message && <p role="status" className="notice">{message}</p>}
    {openId
      ? <ApplicationReview user={user} id={openId} onClose={() => setOpenId(null)} onDone={done} />
      : <>
        <nav aria-label="Application queues" className="flex flex-wrap gap-2">
          {queues.map(q => <button key={q.id} aria-pressed={queue === q.id} onClick={() => { setQueue(q.id); setMessage(""); }}>
            {q.label}{listing ? ` (${listing.counts[q.id]})` : ""}</button>)}
        </nav>
        {error && <p role="alert">{error} <button onClick={() => setRefresh(n => n + 1)}>Retry</button></p>}
        {!listing && !error && <p role="status">Loading applications…</p>}
        {listing && listing.queue === queue && <ApplicationList listing={listing} onOpen={id => { setMessage(""); setOpenId(id); }} />}
        <GlobalExport user={user} />
      </>}
  </div>;
}

function ApplicationList({ listing, onOpen }: { listing: Listing; onOpen: (id: string) => void }) {
  if (!listing.items.length) {
    return <p className="panel">{listing.queue === "decided" ? "No applications have been decided in the last 90 days." : "No applications here."}</p>;
  }
  return <ul className="grid gap-3" aria-label="Applications">{listing.items.map(a =>
    <li key={a.id} className={`panel flex flex-wrap items-center justify-between gap-3${a.overdue ? " flagged" : ""}`}>
      <div className="min-w-0">
        <p className="break-words font-semibold">{a.name}</p>
        <p className="break-words text-sm text-slate-600">{[a.jobTitle, a.employer].filter(Boolean).join(", ")} · {a.email}</p>
        <p className="mt-1 text-sm">
          <span className="tag">{applicationStates[a.state]}</span>
          <span className="tag">{a.paid ? "Fee paid" : "Fee unpaid"}</span>
          {a.overdue && <span className="tag">Over {turnaroundDays} days</span>}
          {listing.queue === "decided"
            ? <>{a.decidedAt && formatKampalaDate(a.decidedAt)} by {a.decidedBy}{a.memberNumber && <> · {a.memberNumber}</>}</>
            : a.waitingSince && <>{a.waitingSince === a.submittedAt ? "Submitted" : "Resubmitted"} {formatKampalaDate(a.waitingSince)} ·{" "}
              {a.daysWaiting === 1 ? "1 day" : `${a.daysWaiting} days`} ago</>}
        </p>
      </div>
      <button onClick={() => onOpen(a.id)} aria-label={`Open ${a.name}'s application`}>Open</button>
    </li>)}
  </ul>;
}

function ApplicationReview({ user, id, onClose, onDone }: {
  user: User; id: string; onClose: () => void; onDone: (message: string) => void;
}) {
  const [detail, setDetail] = useState<Detail>();
  const [checks, setChecks] = useState<Record<ReviewCheck, boolean>>();
  const [note, setNote] = useState("");
  const [form, setForm] = useState<"return" | "sendBack" | "reject" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");

  useEffect(() => {
    let current = true;
    void user.getIdToken().then(token => getApplication(token, id)).then(r => {
      if (!current) return;
      if (r.ok) { setDetail(r.value); setChecks(r.value.checks); setNote(r.value.reviewNote); } else setError(r.message);
    }).catch(() => { if (current) setError("Could not open the application. Try again."); });
    return () => { current = false; };
  }, [user, id]);

  async function run(action: (token: string) => Promise<{ ok: true } | { ok: false; message: string }>, success: string) {
    setBusy(true); setError(""); setSaved("");
    try {
      const r = await action(await user.getIdToken());
      if (r.ok) onDone(success); else setError(r.message);
    } catch { setError("That did not go through. Check your connection and try again."); }
    finally { setBusy(false); }
  }

  async function saveChecklist() {
    setBusy(true); setError(""); setSaved("");
    try {
      const r = await saveApplicationReview(await user.getIdToken(), id, checks, note);
      if (r.ok) setSaved("Checklist saved."); else setError(r.message);
    } catch { setError("Could not save the checklist. Try again."); }
    finally { setBusy(false); }
  }

  function submitReason(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = String(new FormData(event.currentTarget).get("text") ?? "");
    const name = detail!.name;
    if (form === "return") void run(t => returnToApplicant(t, id, text), `${name}'s application was returned; they have been emailed what to correct.`);
    if (form === "sendBack") void run(t => sendBack(t, id, text), `${name}'s application was sent back to the Membership office.`);
    if (form === "reject") void run(t => reject(t, id, text), `${name}'s application was not approved; they have been emailed the reason.`);
  }

  const back = <button onClick={onClose} className="justify-self-start">← Back to applications</button>;
  if (error && !detail) return <div className="grid gap-4">{back}<p role="alert">{error}</p></div>;
  if (!detail || !checks) return <div className="grid gap-4">{back}<p role="status">Opening application…</p></div>;
  const f = detail.fields;
  const allTicked = Object.values(checks).every(Boolean);

  return <article className="grid gap-5" aria-labelledby="application-heading">
    {back}
    <header className="panel">
      <h2 id="application-heading" className="break-words text-xl font-semibold">{detail.name}</h2>
      <p className="mt-1 break-words text-slate-600">{detail.email}</p>
      <p className="mt-2 text-sm">
        <span className="tag">{applicationStates[detail.state]}</span>
        {detail.overdue && <span className="tag">Over {turnaroundDays} days</span>}
        {detail.submittedAt && <>Submitted {formatKampalaDateTime(detail.submittedAt)}</>}
        {detail.memberNumber && <> · Member {detail.memberNumber}</>}
      </p>
      {detail.invoice && <p className="mt-2">Joining fee {formatUgx(detail.invoice.amountUgx)} · invoice {detail.invoice.number} ·{" "}
        <strong>{detail.invoice.status === "paid" ? "Paid" : "Not paid yet"}</strong></p>}
      {detail.sendBackNote && <p className="notice mt-3">Management sent this back: {detail.sendBackNote}</p>}
      {detail.returnNote && <p className="notice mt-3">Waiting for the applicant to correct: {detail.returnNote}</p>}
      {detail.state === "rejected" && detail.reason && <p className="notice mt-3">Reason given: {detail.reason}</p>}
    </header>

    <Group title="Applicant">
      <Fields items={[
        ["Category", detail.category], ["Title", f.title], ["Full name", f.fullName], ["Date of birth", f.dateOfBirth],
        ["Gender", genders[f.gender as keyof typeof genders] ?? ""], ["Nationality", f.nationality], ["National ID or passport", f.idNumber],
        ["Mobile", f.phone], ["Alternative phone", f.alternativePhone], ["Address", f.address],
        ["Previous member number", f.forgotMemberNumber ? "Forgotten (was a member)" : f.previousMemberNumber], ["IIA Global or CIA ID", f.globalId],
      ]} />
    </Group>
    <Group title="Work and qualifications">
      <Fields items={[
        ["Employer", f.employer], ["Job title", f.jobTitle], ["Sector", f.sector], ["Experience", f.experienceYears ? `${f.experienceYears} years` : ""],
        ["Highest qualification", f.qualification], ["Institution", f.institution], ["Year completed", f.graduationYear],
        ["Professional qualifications", f.professionalQualifications], ["Other bodies", f.otherBodies],
      ]} />
    </Group>
    <Group title="Supervisor reference">
      <Fields items={[
        ["Name", f.refereeName], ["Position", f.refereePosition], ["Organisation", f.refereeOrganisation],
        ["Email", f.refereeEmail], ["Phone", f.refereePhone],
      ]} />
    </Group>
    <Group title="Declarations">
      <p>Disciplinary record or conviction: <strong>{f.hasDisciplinaryRecord === "yes" ? "Yes" : "No"}</strong></p>
      {f.disciplinaryDetails && <p className="mt-2 whitespace-pre-line">{f.disciplinaryDetails}</p>}
      <p className="mt-2 text-sm text-slate-600">Code of Ethics, accuracy, data use and service messages accepted.{f.newsletter ? " Wants the newsletter." : ""}</p>
    </Group>
    <Group title="Documents">
      <ul className="divide-y divide-slate-200">{detail.documents.map(d => <li key={d.kind} className="flex items-center justify-between gap-3 py-2">
        <span className="min-w-0 flex-1 break-words"><strong className="block sm:inline">{d.label}</strong><span className="hidden sm:inline"> · </span>
          <span className="text-slate-600">{d.name}</span></span>
        <OpenDocument user={user} id={id} kind={d.kind} label={d.label} />
      </li>)}</ul>
    </Group>

    <Group title="Review">
      <fieldset disabled={!detail.can.review || busy} className="grid gap-2">
        <legend className="sr-only">Review checklist</legend>
        {(Object.keys(reviewChecks) as ReviewCheck[]).map(key => <label key={key} className="choice !items-start">
          <input type="checkbox" className="mt-1" checked={checks[key]} onChange={e => setChecks({ ...checks, [key]: e.target.checked })} />
          <span>{reviewChecks[key]}</span>
        </label>)}
        <label className="mt-2">Review note <small className="font-normal text-slate-600">(for staff only)</small>
          <textarea rows={2} maxLength={1000} value={note} onChange={e => setNote(e.target.value)} /></label>
      </fieldset>
      {detail.recommendedBy && <p className="mt-3 text-sm text-slate-600">Recommended by {detail.recommendedBy}.</p>}
      {saved && <p role="status" className="mt-3">{saved}</p>}
      {error && <p role="alert" className="mt-3">{error}</p>}

      {form ? <form onSubmit={submitReason} className="mt-4 grid gap-3">
        <label>{form === "return" ? "What the applicant needs to correct (they will be emailed this)"
          : form === "sendBack" ? "Why it is going back for review" : "Reason the applicant will see"}
          <textarea name="text" required rows={3} maxLength={1000} disabled={busy} /></label>
        <div className="flex flex-wrap gap-2">
          <button type="submit" className="primary" disabled={busy}>
            {form === "return" ? "Return to applicant" : form === "sendBack" ? "Send back" : "Confirm: do not approve"}</button>
          <button type="button" disabled={busy} onClick={() => setForm(null)}>Cancel</button>
        </div>
      </form> : <div className="mt-4 flex flex-wrap gap-2">
        {detail.can.review && <>
          <button className="primary" disabled={busy || !allTicked} onClick={() => void run(t => recommend(t, id, checks, note),
            `${detail.name}'s application was recommended; Management has been told.`)}>Recommend approval</button>
          <button disabled={busy} onClick={() => void saveChecklist()}>Save checklist</button>
          <button disabled={busy} onClick={() => setForm("return")}>Return to applicant</button>
        </>}
        {detail.can.decide && <>
          <button className="primary" disabled={busy || !detail.paid} onClick={() => void run(t => approve(t, id),
            `${detail.name} is now a member and has been sent a welcome email.`)}>Approve and add to register</button>
          <button disabled={busy} onClick={() => setForm("sendBack")}>Send back for review</button>
        </>}
        {detail.can.reject && <button disabled={busy} onClick={() => setForm("reject")}>Do not approve</button>}
      </div>}
      {detail.can.review && !allTicked && <p className="mt-2 text-sm text-slate-600">Tick every check to recommend approval.</p>}
      {detail.can.decide && !detail.paid && <p className="mt-2 text-sm text-slate-600">Approval opens once Finance confirms the joining fee.</p>}
      {detail.state === "recommended" && detail.recommendedByMe && <p className="mt-2 text-sm text-slate-600">You recommended this application, so a different person must decide it.</p>}
    </Group>

    {detail.history.length > 0 && <Group title="History">
      <ol className="divide-y divide-slate-200">{detail.history.map((h, i) => <li key={i} className="break-words py-2">
        <strong>{historyLabels[h.action] ?? h.action}</strong>
        <span className="block text-sm text-slate-600">{h.at && formatKampalaDateTime(h.at)} · {h.by}</span>
        {h.note && <span className="mt-1 block whitespace-pre-line">{h.note}</span>}
      </li>)}</ol>
    </Group>}
  </article>;
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return <section className="panel" aria-label={title}><h3 className="section-title">{title}</h3>{children}</section>;
}

function Fields({ items }: { items: [string, string][] }) {
  return <dl className="member-fields application-fields">{items.filter(([, value]) => value).map(([label, value]) =>
    <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;
}

/** Opens a document in a new tab. The tab is opened at the click so pop-up blockers allow it. */
function OpenDocument({ user, id, kind, label }: { user: User; id: string; kind: string; label: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function open() {
    setBusy(true); setError("");
    const tab = window.open("", "_blank");
    try {
      const response = await fetch("/staff/application-document", {
        method: "POST", headers: { Authorization: `Bearer ${await user.getIdToken()}`, "Content-Type": "application/json" },
        body: JSON.stringify({ id, kind }),
      });
      if (!response.ok) {
        tab?.close();
        setError((await response.json().catch(() => null))?.message ?? "Could not open the document. Try again.");
        return;
      }
      const url = URL.createObjectURL(await response.blob());
      if (tab) tab.location.href = url;
      else { const link = document.createElement("a"); link.href = url; link.download = `${label}`; link.click(); }
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch { tab?.close(); setError("Could not open the document. Try again."); }
    finally { setBusy(false); }
  }
  return <span className="grid shrink-0 justify-items-end">
    <button className="text-sm" disabled={busy} onClick={() => void open()} aria-label={`Open ${label}`}>{busy ? "Opening…" : "Open"}</button>
    {error && <span role="alert" className="text-sm">{error}</span>}
  </span>;
}

function GlobalExport({ user }: { user: User }) {
  const [includeSent, setIncludeSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  async function download() {
    setBusy(true); setError(""); setStatus("");
    try {
      const r = await downloadGlobalExport(await user.getIdToken(), includeSent);
      if (!r.ok) { setError(r.message); return; }
      const link = document.createElement("a");
      link.href = URL.createObjectURL(new Blob([r.value.csv], { type: "text/csv;charset=utf-8" }));
      link.download = r.value.filename;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
      setStatus(`Downloaded ${r.value.count} ${r.value.count === 1 ? "member" : "members"}${includeSent ? "" : ", now marked as sent"}.`);
    } catch { setError("Could not prepare the file. Try again."); }
    finally { setBusy(false); }
  }
  return <section className="panel" aria-labelledby="global-export-heading">
    <h2 id="global-export-heading" className="section-title">IIA Global registration</h2>
    <p>Download newly approved members for registration with IIA Global, as a CSV that opens in Excel. Members in the file are marked as sent.</p>
    <label className="choice mt-3"><input type="checkbox" checked={includeSent} onChange={e => setIncludeSent(e.target.checked)} />
      Include members sent before (nothing is marked)</label>
    <button className="mt-3" disabled={busy} onClick={() => void download()}>{busy ? "Preparing…" : "Download for IIA Global (CSV)"}</button>
    {status && <p role="status" className="mt-2">{status}</p>}
    {error && <p role="alert" className="mt-2">{error}</p>}
  </section>;
}
