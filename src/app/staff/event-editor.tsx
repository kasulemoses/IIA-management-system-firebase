"use client";

import { useState, type FormEvent } from "react";
import type { User } from "firebase/auth";
import { EventDetails } from "@/features/events/event-details";
import { formatEventTime } from "@/features/events/event-time";
import {
  publicationStatus, startInstant, type AuditEntry, type EventDraft,
  type EventFields, type EventRole, type Operation,
} from "@/features/staff-events/model";
import { getEvent, updateEvent } from "./actions";

const blankFields: EventFields = { title: "", description: "", venue: "", startLocal: "" };
const actionLabel = { save: "Saved draft", publish: "Published", withdraw: "Withdrew publication" };

export function EventEditor({ user, role, initial, initialHistory, onClose }: {
  user: User; role: EventRole; initial: EventDraft | null; initialHistory: AuditEntry[]; onClose: () => void;
}) {
  const [saved, setSaved] = useState(initial);
  const [fields, setFields] = useState<EventFields>(initial ?? blankFields);
  const [slug, setSlug] = useState(initial?.slug ?? "");
  const [history, setHistory] = useState(initialHistory);
  const [preview, setPreview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const dirty = (Object.keys(blankFields) as (keyof EventFields)[]).some(key => fields[key] !== (saved ?? blankFields)[key]) ||
    slug !== (saved?.slug ?? "");

  function edit(field: keyof EventFields, value: string) {
    setFields(prev => ({ ...prev, [field]: value }));
    setNotice("");
  }

  async function change(operation: Operation) {
    setBusy(true); setError(""); setNotice("");
    try {
      const token = await user.getIdToken();
      const response = await updateEvent(token, {
        slug, operation, expectedVersion: saved?.version ?? 0,
        ...(operation === "save" ? { fields } : {}),
      });
      if (!response.ok) { setError(response.message); return; }
      const draft = response.value;
      setSaved(draft); setFields(draft); setPreview(false);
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
      {error && <p role="alert" className="mb-4">{error}</p>}
      {notice && <p role="status" className="mb-4">{notice}</p>}
      {preview && saved ? <section className="panel">
        <p className="font-semibold text-teal-800">Staff preview · version {saved.version}</p>
        <EventDetails {...saved} startsAt={startInstant(saved.startLocal)} />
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
          <fieldset disabled={busy} className="grid gap-4">
            <label>Event title<input required maxLength={180} value={fields.title} onChange={e => edit("title", e.target.value)} /></label>
            <label>Public link ending<input required maxLength={100} pattern="[a-z0-9]+(-[a-z0-9]+)*" placeholder="annual-audit-workshop"
              readOnly={Boolean(saved)} value={slug} onChange={e => setSlug(e.target.value)} aria-describedby="slug-hint" /></label>
            <small id="slug-hint">The link /events/{slug || "your-event"} stays the same after the first save.</small>
            <label>Starts at (Kampala time)<input type="datetime-local" required value={fields.startLocal} onChange={e => edit("startLocal", e.target.value)} /></label>
            <label>Public venue or delivery mode<input required maxLength={250} value={fields.venue} onChange={e => edit("venue", e.target.value)} /></label>
            <label>Public description<textarea required rows={5} maxLength={8000} value={fields.description} onChange={e => edit("description", e.target.value)} /></label>
            <div className="flex flex-wrap gap-3">
              <button className="primary" disabled={Boolean(saved) && !dirty}>Save draft</button>
              {saved && <button type="button" disabled={dirty} onClick={() => setPreview(true)}>Preview saved version</button>}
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
        <ol className="divide-y divide-stone-200">{history.map(entry => <li key={entry.version} className="py-3">
          <strong>{actionLabel[entry.operation]}</strong> · Version {entry.version}<br />
          {entry.actor} · {formatEventTime(new Date(entry.at))}
        </li>)}</ol>
      </section>}
    </div>
  </>;
}
