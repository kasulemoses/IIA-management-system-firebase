"use client";

import { useEffect, useState } from "react";
import type { User } from "firebase/auth";
import { formatKampalaDateTime } from "@/lib/format/dates";
import { getActivity } from "./access-actions";

type Page = Extract<Awaited<ReturnType<typeof getActivity>>, { ok: true }>["value"];
const areaLabels = { events: "Events", members: "Members", staff: "Staff access", payments: "Payments", checkIn: "Check-in", applications: "Applications" } as const;

export function ActivityWorkspace({ user }: { user: User }) {
  const [items, setItems] = useState<Page["items"]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [cursor, setCursor] = useState<string>();
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    void user.getIdToken().then(token => getActivity(token, cursor)).then(r => {
      if (!current) return;
      if (!r.ok) { setError(r.message); return; }
      setItems(prev => cursor ? [...prev, ...r.value.items] : r.value.items);
      setNext(r.value.next); setError("");
    }).catch(() => { if (current) setError("Could not load staff activity."); })
      .finally(() => { if (current) setBusy(false); });
    return () => { current = false; };
  }, [user, cursor, attempt]);

  return <>
    <h1>Staff activity</h1>
    <p className="mb-4">Every staff change is recorded with the person, date and time. These records cannot be changed from the system.</p>
    {error && <p role="alert">{error} <button onClick={() => { setBusy(true); setAttempt(a => a + 1); }}>Retry</button></p>}
    {busy && <p role="status">Loading activity…</p>}
    {!busy && !error && items.length === 0 && <p>No staff activity has been recorded yet.</p>}
    {items.length > 0 && <ol className="panel divide-y divide-slate-200">{items.map(item =>
      <li key={item.id} className="break-words py-3 first:pt-0 last:pb-0">
        <p><span className="tag">{areaLabels[item.area] ?? item.area}</span> {item.summary}</p>
        <p className="text-sm text-slate-600">{item.actor} · {formatKampalaDateTime(item.at)}</p>
      </li>)}</ol>}
    {next && <button className="mt-4" disabled={busy} onClick={() => { setBusy(true); setCursor(next); }}>Load older activity</button>}
  </>;
}
