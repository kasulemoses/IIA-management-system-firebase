"use client";

import { useEffect, useState } from "react";
import type { User } from "firebase/auth";
import { publicationStatus } from "@/features/staff-events/model";
import { getEvents, getEvent } from "./actions";
import { EventEditor } from "./event-editor";

type Success<T> = T extends { ok: true; value: infer Value } ? Value : never;
type Directory = Success<Awaited<ReturnType<typeof getEvents>>>;
type Detail = Success<Awaited<ReturnType<typeof getEvent>>>;

export function EventsWorkspace({ user }: { user: User }) {
  const [list, setList] = useState<Directory>();
  const [selection, setSelection] = useState<Detail | "new" | null>(null);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(true);

  const [request, setRequest] = useState<{ after?: string }>({});

  useEffect(() => {
    let current = true;
    async function fetchPage() {
      const token = await user.getIdToken();
      const response = await getEvents(token, request.after);
      if (!current) return;
      if (!response.ok) {
        setList(undefined);
        setNotice(response.message);
        return;
      }
      const page = response.value;
      setList(prev => request.after && prev ? { ...page, items: [...prev.items, ...page.items] } : page);
    }
    void fetchPage()
      .catch(() => { if (current) setNotice("Could not load the event workspace. Try again."); })
      .finally(() => { if (current) setBusy(false); });
    return () => { current = false; };
  }, [user, request]);

  function reload(after?: string) {
    setBusy(true);
    setNotice("");
    setRequest({ after });
  }

  async function open(slug: string) {
    setBusy(true); setNotice("");
    try {
      const response = await getEvent(await user.getIdToken(), slug);
      if (response.ok) setSelection(response.value);
      else setNotice(response.message);
    } catch { setNotice("Could not open the event. Try again."); }
    finally { setBusy(false); }
  }

  if (selection && list) return <EventEditor user={user} role={list.role}
    initial={selection === "new" ? null : selection.draft}
    initialHistory={selection === "new" ? [] : selection.history}
    onClose={() => { setSelection(null); reload(); }} />;

  return <>
    <div className="flex flex-wrap items-baseline justify-between gap-3">
      <h1>Event workspace</h1>
      {list && <button className="primary" onClick={() => setSelection("new")} disabled={busy}>Create event</button>}
    </div>
    {notice && <p role="alert" className="my-4">{notice} <button onClick={() => reload()} disabled={busy}>Retry</button></p>}
    {busy && <p role="status">Loading events…</p>}
    {list && <div className="panel">
      {list.items.length === 0 ? <p>Your team has no event drafts yet.</p> :
        <ul className="divide-y divide-stone-200">{list.items.map(item =>
          <li key={item.slug} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <button onClick={() => void open(item.slug)} disabled={busy}>{item.title}</button>
            <span>{publicationStatus(item)}</span>
          </li>)}</ul>}
      {list.next && <button className="mt-3" disabled={busy} onClick={() => reload(list.next ?? undefined)}>Load more events</button>}
    </div>}
  </>;
}
