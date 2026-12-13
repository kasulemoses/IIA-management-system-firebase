"use client";

import { useEffect, useState } from "react";
import type { User } from "firebase/auth";
import { formatUgx } from "@/features/events/event-time";
import { attendanceLabels, paymentLabels } from "@/features/registrations/model";
import { formatKampalaDate, formatKampalaDateTime } from "@/lib/format/dates";
import { downloadAttendees, getRegistrationEvents, getRegistrations } from "./registration-actions";
import { EventReportPanel } from "./event-report";

type Events = Extract<Awaited<ReturnType<typeof getRegistrationEvents>>, { ok: true }>["value"];
type Page = Extract<Awaited<ReturnType<typeof getRegistrations>>, { ok: true }>["value"];

const capacityText = (registered: number, capacity: number | null) =>
  capacity === null ? `${registered} registered` : `${registered} of ${capacity.toLocaleString("en-UG")} places taken`;

export function RegistrationsWorkspace({ user }: { user: User }) {
  const [events, setEvents] = useState<Events>();
  const [selected, setSelected] = useState<Events[number] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let current = true;
    void user.getIdToken().then(getRegistrationEvents).then(r => {
      if (!current) return;
      if (r.ok) setEvents(r.value); else setError(r.message);
    }).catch(() => { if (current) setError("Could not load events. Try again."); });
    return () => { current = false; };
  }, [user]);

  if (selected) return <EventView user={user} event={selected} onBack={() => setSelected(null)} />;
  return <>
    <h1>Registrations</h1>
    {error && <p role="alert">{error}</p>}
    {!events && !error && <p role="status">Loading events…</p>}
    {events && events.length === 0 && <p>No events have been published yet.</p>}
    {events && events.length > 0 && <ul className="panel divide-y divide-stone-200">{events.map(event =>
      <li key={event.slug} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
        <span className="min-w-0 break-words"><button onClick={() => setSelected(event)}>{event.title}</button>
          <span className="block text-sm text-stone-600">{formatKampalaDate(event.startsAt)}</span></span>
        <span>{capacityText(event.registered, event.capacity)}</span>
      </li>)}</ul>}
  </>;
}

function EventView({ user, event, onBack }: { user: User; event: Events[number]; onBack: () => void }) {
  const [view, setView] = useState<"participants" | "report">("participants");
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState("");

  async function download() {
    setDownloading(true); setError("");
    try {
      const r = await downloadAttendees(await user.getIdToken(), event.slug);
      if (!r.ok) { setError(r.message); return; }
      const link = document.createElement("a");
      link.href = URL.createObjectURL(new Blob([r.value.csv], { type: "text/csv;charset=utf-8" }));
      link.download = r.value.filename;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
    } catch { setError("Could not prepare the attendee list. Try again."); }
    finally { setDownloading(false); }
  }

  return <>
    <button onClick={onBack} className="print:hidden">All events</button>
    <h1 className="mt-6 break-words">{event.title}</h1>
    <div className="mb-6 flex flex-wrap gap-2 print:hidden">
      <div role="group" aria-label="Show" className="flex gap-2">
        <button aria-pressed={view === "participants"} onClick={() => setView("participants")}>Participants</button>
        <button aria-pressed={view === "report"} onClick={() => setView("report")}>Report</button>
      </div>
      <button onClick={() => void download()} disabled={downloading}>{downloading ? "Preparing…" : "Download attendee list (Excel CSV)"}</button>
    </div>
    {error && <p role="alert" className="mb-4">{error}</p>}
    {view === "participants" ? <EventRegistrations user={user} event={event} /> : <EventReportPanel user={user} slug={event.slug} />}
  </>;
}

function EventRegistrations({ user, event }: { user: User; event: Events[number] }) {
  const [page, setPage] = useState<Page>();
  const [cursor, setCursor] = useState<string>();
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let current = true;
    void user.getIdToken().then(token => getRegistrations(token, event.slug, cursor)).then(r => {
      if (!current) return;
      if (!r.ok) { setError(r.message); return; }
      setPage(prev => cursor && prev ? { ...r.value, items: [...prev.items, ...r.value.items] } : r.value);
    }).catch(() => { if (current) setError("Could not load registrations. Try again."); })
      .finally(() => { if (current) setBusy(false); });
    return () => { current = false; };
  }, [user, event.slug, cursor]);

  const unpaid = page?.items.filter(r => r.paymentStatus === "unpaid").length ?? 0;
  return <>
    {page && <p className="mb-4">{capacityText(page.registered, page.capacity)}{unpaid > 0 && <> · {unpaid} shown awaiting payment</>}</p>}
    {error && <p role="alert">{error}</p>}
    {busy && <p role="status">Loading registrations…</p>}
    {page && page.items.length === 0 && <p>Nobody has registered yet.</p>}
    {page && page.items.length > 0 && <ul className="panel divide-y divide-stone-200">{page.items.map(r =>
      <li key={r.id} className="grid gap-1 py-3 first:pt-0 last:pb-0 sm:grid-cols-[minmax(0,1fr)_auto] sm:gap-x-6">
        <div className="min-w-0 break-words">
          <p className="font-semibold">{r.attendee.fullName}</p>
          <p className="text-sm">{[r.attendee.organisation, r.attendee.jobTitle].filter(Boolean).join(" · ") || "No organisation given"}</p>
          <p className="text-sm text-stone-600">{r.attendee.email} · {r.attendee.phone} · {attendanceLabels[r.attendee.attendance]}</p>
          {r.attendee.memberNumber && <p className="text-sm text-stone-600">Member {r.attendee.memberNumber}{r.memberVerified && " · verified"}</p>}
        </div>
        <div className="text-sm sm:text-right">
          <p><span className="tag">{paymentLabels[r.paymentStatus]}</span>{r.checkedInAt && <span className="tag">Checked in</span>}</p>
          <p>{r.ticketName} · {formatUgx(r.amountUgx)}</p>
          {r.invoiceNumber && <p className="font-mono">{r.invoiceNumber}</p>}
          <p className="text-stone-600">{formatKampalaDateTime(r.registeredAt)}</p>
        </div>
      </li>)}</ul>}
    {page?.next && <button className="mt-4" disabled={busy} onClick={() => { setBusy(true); setCursor(page.next!); }}>Load more registrations</button>}
  </>;
}
