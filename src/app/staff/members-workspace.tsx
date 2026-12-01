"use client";

import { useEffect, useState } from "react";
import type { User } from "firebase/auth";
import { formatEventTime } from "@/features/events/event-time";
import { sources, type Member } from "@/features/members/model";
import { importHistory, memberPage } from "./member-actions";
import { ImportPanel } from "./import-panel";

type HistoryResult = Extract<Awaited<ReturnType<typeof importHistory>>, { ok: true }>["value"];

export function MembersWorkspace({ user }: { user: User }) {
  const [refresh, setRefresh] = useState(0);
  const [members, setMembers] = useState<(Member & { id: string })[]>([]);
  const [history, setHistory] = useState<HistoryResult>([]);
  const [next, setNext] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [request, setRequest] = useState<{ search: string; after?: string }>({ search: "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(true);

  useEffect(() => {
    let current = true;
    async function load() {
      const token = await user.getIdToken();
      const [page, batches] = await Promise.all([memberPage(token, request.after, request.search), importHistory(token)]);
      if (!current) return;
      if (!page.ok) throw new Error(page.message);
      if (!batches.ok) throw new Error(batches.message);
      setMembers(prev => request.after ? [...prev, ...page.value.items] : page.value.items);
      setNext(page.value.next);
      setHistory(batches.value);
      setError("");
    }
    void load().catch(e => { if (current) setError(e.message || "Could not open the register."); })
      .finally(() => { if (current) setBusy(false); });
    return () => { current = false; };
  }, [request, refresh, user]);

  function reload() {
    setBusy(true);
    setRequest({ search: request.search });
    setRefresh(value => value + 1);
  }

  return <>
    <h1>Member register</h1>
    <ImportPanel user={user} onImported={reload} />
    <section className="panel mt-6" aria-label="Registered members">
      <h2>Registered members</h2>
      <form className="mb-4 flex flex-wrap items-end gap-2" onSubmit={e => {
        e.preventDefault(); setBusy(true); setRequest({ search: search.trim() });
      }}>
        <label>Find by exact Global ID<input value={search} maxLength={150} onChange={e => setSearch(e.target.value)} /></label>
        <button disabled={busy}>Search register</button>
        {request.search && <button type="button" onClick={() => { setSearch(""); setBusy(true); setRequest({ search: "" }); }}>Show all</button>}
      </form>
      {error ? <p role="alert">{error} <button onClick={reload}>Retry</button></p> : <>
        {busy && <p role="status">Loading register…</p>}
        {!busy && !members.length && <p>{request.search ? "No matching member." : "No members have been imported."}</p>}
        <ul className="divide-y divide-stone-200">{members.map(m => <li key={m.id} className="break-words py-3">
          <strong>{m.name || m.globalId}</strong>{m.name && <> · {m.globalId}</>} · {m.status}
          <p>{sources[m.source]} · {m.sourceId}</p>
        </li>)}</ul>
        {next && <button disabled={busy} onClick={() => { setBusy(true); setRequest({ search: request.search, after: next }); }}>Load more members</button>}
      </>}
    </section>
    {!error && history.length > 0 && <section className="mt-6" aria-label="Import history">
      <h2>Recent imports</h2>
      <ul className="divide-y divide-stone-200">{history.map(b => <li key={b.id} className="break-words py-3">
        <strong>{sources[b.source]} · {b.completed ? "Complete" : "In progress"}</strong>
        <p>{b.totals.imported} imported · {b.totals.existing} existing · {b.totals.held} held</p>
        <p>Started by {b.actor} · Updated {formatEventTime(new Date(b.at))}</p>
      </li>)}</ul>
    </section>}
  </>;
}
