"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { User } from "firebase/auth";
import { deskLimit } from "@/features/check-in/model";
import { formatEventSchedule } from "@/features/events/event-time";
import { attendanceLabels, paymentLabels } from "@/features/registrations/model";
import { formatKampalaDateTime } from "@/lib/format/dates";
import { admit, getCheckInCounts, getCheckInEvents, searchAttendees, undoAdmit } from "./check-in-actions";
import { QrCamera } from "./qr-camera";

type Overview = Extract<Awaited<ReturnType<typeof getCheckInEvents>>, { ok: true }>["value"];
type CheckInEvent = Overview["events"][number];
type Result = Extract<Awaited<ReturnType<typeof admit>>, { ok: true }>["value"];
type Attendee = Result["attendee"];

const deskKey = "iia.checkInDesk";
const pollMs = 15_000;

export function CheckInWorkspace({ user }: { user: User }) {
  const [overview, setOverview] = useState<Overview>();
  const [chosen, setChosen] = useState<string>();
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    void user.getIdToken().then(getCheckInEvents).then(r => {
      if (!current) return;
      if (r.ok) { setOverview(r.value); setError(""); } else setError(r.message);
    }).catch(() => { if (current) setError("Could not load events. Check the connection and try again."); });
    return () => { current = false; };
  }, [user, attempt]);

  const event = overview?.events.find(e => e.slug === chosen) ?? (overview?.events.length === 1 ? overview.events[0] : undefined);

  if (error) return <><h1>Check-in</h1><p role="alert">{error} <button onClick={() => setAttempt(a => a + 1)}>Retry</button></p></>;
  if (!overview) return <><h1>Check-in</h1><p role="status">Loading events…</p></>;
  if (event) return <EventDesk key={event.slug} user={user} event={event} canManage={overview.canManage} me={overview.me}
    onBack={overview.events.length > 1 ? () => setChosen(undefined) : undefined} />;

  return <>
    <h1>Check-in</h1>
    {overview.events.length === 0
      ? <p>No events are open for check-in. Check-in opens a day before an event starts and closes a day after it ends.</p>
      : <>
        <p className="mb-4">Choose the event you are checking people in for.</p>
        <ul className="grid gap-3">{overview.events.map(e => <li key={e.slug}>
          <button className="w-full text-left" onClick={() => setChosen(e.slug)}>
            <span className="block break-words font-semibold">{e.title}</span>
            <span className="block text-sm">{formatEventSchedule(new Date(e.startsAt), new Date(e.endsAt))}</span>
            <span className="block text-sm">{e.checkedIn} of {e.registered} checked in</span>
          </button>
        </li>)}</ul>
      </>}
  </>;
}

function EventDesk({ user, event, canManage, me, onBack }: {
  user: User; event: CheckInEvent; canManage: boolean; me: string; onBack?: () => void;
}) {
  // Rendered only after sign-in in the browser, so localStorage is available.
  const [desk, setDesk] = useState(() => localStorage.getItem(deskKey) ?? "Desk 1");
  const [counts, setCounts] = useState({ registered: event.registered, checkedIn: event.checkedIn });
  const [result, setResult] = useState<Result>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [undone, setUndone] = useState("");
  const [camera, setCamera] = useState(false);
  const scanInput = useRef<HTMLInputElement>(null);

  const changeDesk = (value: string) => { setDesk(value); localStorage.setItem(deskKey, value); };

  // Every desk polls the shared count, so all of them show the same total.
  useEffect(() => {
    let current = true;
    const refresh = async () => {
      if (document.hidden) return;
      const r = await getCheckInCounts(await user.getIdToken(), event.slug).catch(() => null);
      if (current && r?.ok) setCounts(r.value);
    };
    const timer = setInterval(() => void refresh(), pollMs);
    return () => { current = false; clearInterval(timer); };
  }, [user, event.slug]);

  const submit = useCallback(async (request: { ticket?: string; registrationId?: string; admitUnpaid?: boolean }) => {
    setBusy(true); setError(""); setUndone("");
    try {
      const r = await admit(await user.getIdToken(), { slug: event.slug, desk, ...request });
      if (r.ok) {
        setResult(r.value);
        setCounts(c => ({ ...c, checkedIn: r.value.checkedIn }));
      } else { setResult(undefined); setError(r.message); }
    } catch {
      setError("Could not reach the check-in service. Check the connection and try again.");
    } finally {
      setBusy(false);
      requestAnimationFrame(() => scanInput.current?.focus());
    }
  }, [user, event.slug, desk]);

  async function scan(form: FormEvent<HTMLFormElement>) {
    form.preventDefault();
    const input = scanInput.current!;
    const ticket = input.value;
    if (!ticket.trim()) return;
    input.value = "";
    await submit({ ticket });
  }

  async function undo(attendee: Attendee) {
    setBusy(true); setError("");
    try {
      const r = await undoAdmit(await user.getIdToken(), event.slug, attendee.id);
      if (r.ok) {
        setCounts(c => ({ ...c, checkedIn: r.value.checkedIn }));
        setResult(undefined);
        setUndone(`Check-in for ${attendee.fullName} was undone.`);
      } else setError(r.message);
    } catch { setError("Could not undo the check-in. Try again."); }
    finally { setBusy(false); }
  }

  return <>
    {onBack && <button onClick={onBack} className="mb-6">All events</button>}
    <h1 className="break-words">{event.title}</h1>
    <p className="checkin-count" role="status" aria-live="polite" aria-atomic="true">
      <strong>{counts.checkedIn}</strong> of {counts.registered} checked in
    </p>

    <section className="panel mt-6" aria-labelledby="scan-heading">
      <h2 id="scan-heading">Scan a ticket</h2>
      <form onSubmit={scan} className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
        <label>Ticket code or link
          <input ref={scanInput} autoFocus autoComplete="off" spellCheck={false} disabled={busy} aria-describedby="scan-hint" />
        </label>
        <button type="submit" className="primary" disabled={busy}>Check in</button>
      </form>
      <small id="scan-hint" className="mt-2 block">Handheld scanners type into this box. Or use this device&apos;s camera.</small>
      <button type="button" className="mt-3" aria-pressed={camera} onClick={() => setCamera(c => !c)}>
        {camera ? "Stop camera" : "Scan with camera"}</button>
      {camera && <QrCamera paused={busy} onScan={text => void submit({ ticket: text })} />}
    </section>

    <div aria-live="polite" className="mt-6">
      {error && <p role="alert">{error}</p>}
      {undone && <p className="notice">{undone}</p>}
      {result && <Outcome result={result} busy={busy} canManage={canManage} me={me}
        onAdmitUnpaid={() => void submit({ registrationId: result.attendee.id, admitUnpaid: true })}
        onUndo={() => void undo(result.attendee)} />}
    </div>

    <FindAttendee user={user} slug={event.slug} busy={busy}
      onCheckIn={id => void submit({ registrationId: id })} />

    <section className="mt-8 grid max-w-xs gap-1" aria-label="Desk settings">
      <label>This desk
        <input value={desk} maxLength={deskLimit} onChange={e => changeDesk(e.target.value)} aria-describedby="desk-hint" />
      </label>
      <small id="desk-hint">Recorded with each check-in, so you can tell desks apart.</small>
    </section>
  </>;
}

function Outcome({ result, busy, canManage, me, onAdmitUnpaid, onUndo }: {
  result: Result; busy: boolean; canManage: boolean; me: string; onAdmitUnpaid: () => void; onUndo: () => void;
}) {
  const { attendee, outcome } = result;
  const canUndo = attendee.checkIn && (attendee.checkIn.byUid === me || canManage);
  const heading = { checkedIn: "Checked in", alreadyCheckedIn: "Already checked in", paymentPending: "Payment pending" }[outcome];
  const tone = { checkedIn: "ok", alreadyCheckedIn: "stop", paymentPending: "wait" }[outcome];

  return <section className={`checkin-result ${tone}`} aria-label={`${heading}: ${attendee.fullName}`}>
    <p className="checkin-heading">{heading}</p>
    <p className="break-words text-xl font-semibold">{attendee.fullName}</p>
    <p className="break-words">{[attendee.organisation, attendee.ticketName, attendanceLabels[attendee.attendance]].filter(Boolean).join(" · ")}</p>
    {attendee.attendance === "online" && <p className="mt-1">Registered to attend online.</p>}
    {outcome === "alreadyCheckedIn" && attendee.checkIn && <p className="mt-2">
      At {attendee.checkIn.desk}, {formatKampalaDateTime(attendee.checkIn.at)}, by {attendee.checkIn.by}. Check the person&apos;s name against their ID before letting them in.</p>}
    {outcome === "checkedIn" && attendee.checkIn?.admittedUnpaid && <p className="mt-2">Admitted with payment pending. Finance will follow up.</p>}
    {outcome === "paymentPending" && <>
      <p className="mt-2">Invoice {attendee.invoiceNumber} is not yet paid.</p>
      {canManage
        ? <button className="primary mt-3" disabled={busy} onClick={onAdmitUnpaid}>Admit with payment pending</button>
        : <p className="mt-2 font-semibold">Send this person to an events officer or the Finance desk.</p>}
    </>}
    {canUndo && <button className="mt-3" disabled={busy} onClick={onUndo}>Undo check-in</button>}
  </section>;
}

function FindAttendee({ user, slug, busy, onCheckIn }: { user: User; slug: string; busy: boolean; onCheckIn: (id: string) => void }) {
  const [matches, setMatches] = useState<Attendee[]>();
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState("");

  async function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const query = String(new FormData(event.currentTarget).get("query") ?? "");
    setSearching(true); setError("");
    try {
      const r = await searchAttendees(await user.getIdToken(), slug, query);
      if (r.ok) setMatches(r.value); else { setMatches(undefined); setError(r.message); }
    } catch { setError("Could not search. Try again."); }
    finally { setSearching(false); }
  }

  return <section className="panel mt-8" aria-labelledby="find-heading">
    <h2 id="find-heading">Find a participant</h2>
    <p className="mb-3">For people without their QR code. Check their name against their ID.</p>
    <form onSubmit={search} className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
      <label>Name, phone or invoice number<input name="query" autoComplete="off" required /></label>
      <button type="submit" disabled={searching}>Search</button>
    </form>
    {error && <p role="alert" className="mt-3">{error}</p>}
    {matches && matches.length === 0 && <p className="mt-3">Nobody registered for this event matches. Check the spelling, or try a phone number.</p>}
    {matches && matches.length > 0 && <ul className="mt-4 divide-y divide-stone-200" aria-label="Matching participants">{matches.map(m =>
      <li key={m.id} className="grid gap-2 py-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-x-6">
        <div className="min-w-0 break-words">
          <p className="font-semibold">{m.fullName}</p>
          <p className="text-sm">{[m.organisation, m.ticketName, m.phoneHint && `phone ${m.phoneHint}`].filter(Boolean).join(" · ")}</p>
          <p className="text-sm"><span className="tag">{paymentLabels[m.paymentStatus]}</span>
            {m.checkIn && <span className="tag">Checked in {formatKampalaDateTime(m.checkIn.at)}</span>}</p>
        </div>
        <button disabled={busy || Boolean(m.checkIn)} onClick={() => { onCheckIn(m.id); setMatches(ms => ms?.filter(x => x.id !== m.id)); }}
          aria-label={`Check in ${m.fullName}`}>Check in</button>
      </li>)}</ul>}
  </section>;
}
