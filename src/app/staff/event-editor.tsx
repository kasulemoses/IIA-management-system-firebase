"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import type { User } from "firebase/auth";
import { EventDetails } from "@/features/events/event-details";
import { formatEventTime } from "@/features/events/event-time";
import {
  publicationStatus, toPublishedEvent, type AuditEntry, type EventDraft, type EventRole, type Operation, type PublishedEvent,
} from "@/features/staff-events/model";
import { getEvent, updateEvent } from "./actions";
import { EventFormFields, newEventForm, toFields, toForm, type EventForm } from "./event-form";

function previewOf(draft: EventDraft | null): PublishedEvent | null {
  try { return draft && toPublishedEvent(draft); } catch { return null; }
}
const actionLabel = { save: "Saved draft", publish: "Published", withdraw: "Withdrew publication" };

export function EventEditor({ user, role, initial, initialHistory, onClose }: {
  user: User; role: EventRole; initial: EventDraft | null; initialHistory: AuditEntry[]; onClose: () => void;
}) {
  const [saved, setSaved] = useState(initial);
  const [form, setForm] = useState<EventForm>(() => initial ? toForm(initial) : newEventForm());
  const [slug, setSlug] = useState(initial?.slug ?? "");
  const [history, setHistory] = useState(initialHistory);
  const [preview, setPreview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const messageRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (error || notice) messageRef.current?.scrollIntoView({ block: "center" }); }, [error, notice]);
  const [pristine] = useState(() => JSON.stringify(form));
  const [savedForm, setSavedForm] = useState<string | null>(initial ? pristine : null);
  const dirty = JSON.stringify(form) !== (savedForm ?? pristine) || slug !== (saved?.slug ?? "");
  const published = previewOf(saved);

  function edit(next: EventForm) {
    setForm(next);
    setNotice("");
  }

  async function change(operation: Operation) {
    setBusy(true); setError(""); setNotice("");
    try {
      const token = await user.getIdToken();
      const response = await updateEvent(token, {
        slug, operation, expectedVersion: saved?.version ?? 0,
        ...(operation === "save" ? { fields: toFields(form) } : {}),
      });
      if (!response.ok) { setError(response.message); return; }
      const draft = response.value;
      const nextForm = toForm(draft);
      setSaved(draft); setForm(nextForm); setSavedForm(JSON.stringify(nextForm)); setPreview(false);
      setNotice(operation === "save" ? "Draft saved." : operation === "publish" ? "The event is now public." : "The event has been withdrawn from the website.");
      const detail = await getEvent(token, slug);
      if (detail.ok) setHistory(detail.value.history);
    } catch {
      setError("Could not confirm the latest event state. Reopen the event from the workspace to check.");
    } finally { setBusy(false); }
  }

  function save(event: FormEvent) {
    event.preventDefault();
    void change("save");
  }

  return <>
    <button disabled={busy} onClick={() => {
      if (!dirty || window.confirm("Discard your unsaved changes?")) onClose();
    }}>Back to events</button>
    <div className="mt-6">
      {error && <p ref={messageRef} role="alert" className="mb-4">{error}</p>}
      {notice && <p ref={messageRef} role="status" className="mb-4">{notice}</p>}
      {preview && saved && published ? <section className="panel">
        <p className="font-semibold text-brand-800">Staff preview · version {saved.version}</p>
        <EventDetails {...published} />
        <div className="mt-6 flex flex-wrap gap-3">
          <button disabled={busy} onClick={() => setPreview(false)}>Return to editor</button>
          {role === "publisher" && saved.publishedVersion !== saved.version &&
            <button className="primary" disabled={busy} onClick={() => void change("publish")}>Publish this version</button>}
        </div>
      </section> : <>
        <h1>{saved ? "Edit event" : "Create event"}</h1>
        {saved && <p className="mb-4">{publicationStatus(saved)} · Version {saved.version}
          {saved.publishedVersion !== null && <> · <a className="underline" href={`/events/${slug}`}>View public event</a></>}
        </p>}
        <form className="panel grid gap-4" onSubmit={save}>
          <fieldset disabled={busy} className="grid gap-8">
            <EventFormFields form={form} onChange={edit} slug={slug} onSlugChange={setSlug} slugLocked={Boolean(saved)} />
            <div className="flex flex-wrap gap-3">
              <button className="primary" disabled={Boolean(saved) && !dirty}>Save draft</button>
              {saved && <button type="button" disabled={dirty || !published} onClick={() => setPreview(true)}>Preview saved version</button>}
              {saved && saved.publishedVersion !== null && role === "publisher" &&
                <button type="button" disabled={dirty} onClick={() => {
                  if (window.confirm("Withdraw this event from the public website?")) void change("withdraw");
                }}>Withdraw from website</button>}
            </div>
          </fieldset>
        </form>
      </>}
      {history.length > 0 && <section className="mt-8">
        <h2>Recent activity</h2>
        <ol className="divide-y divide-slate-200">{history.map(entry => <li key={entry.version} className="py-3">
          <strong>{actionLabel[entry.operation]}</strong> · Version {entry.version}<br />
          {entry.actor} · {formatEventTime(new Date(entry.at))}
        </li>)}</ol>
      </section>}
    </div>
  </>;
}
