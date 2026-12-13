"use client";

import { useEffect, useState, type FormEvent } from "react";
import type { User } from "firebase/auth";
import { HistoryImportPanel } from "./history-import-panel";
import { memberStatuses, registerSources, sources } from "@/features/members/model";
import { formatKampalaDate, formatKampalaDateTime } from "@/lib/format/dates";
import { getExceptions, importHistory, memberPage } from "./member-actions";
import { ImportPanel } from "./import-panel";
import { MemberReview, type ReviewOverview } from "./member-review";
import { ProfileRequests } from "./profile-requests";
import { RenewalsPanel } from "./renewals-panel";
import { LettersPanel } from "./letters-panel";

type Page = Extract<Awaited<ReturnType<typeof memberPage>>, { ok: true }>["value"];
type History = Extract<Awaited<ReturnType<typeof importHistory>>, { ok: true }>["value"];

export function MembersWorkspace({ user }: { user: User }) {
  const [overview, setOverview] = useState<ReviewOverview>();
  const [history, setHistory] = useState<History>([]);
  const [refresh, setRefresh] = useState(0);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    let current = true;
    void (async () => {
      const token = await user.getIdToken();
      const review = await getExceptions(token);
      if (!current) return;
      if (!review.ok) { setError(review.message); return; }
      setOverview(review.value); setError("");
      if (review.value.canCorrect) {
        const batches = await importHistory(token);
        if (current && batches.ok) setHistory(batches.value);
      }
    })().catch(() => { if (current) setError("Could not open the member workspace. Try again."); });
    return () => { current = false; };
  }, [user, refresh]);

  const changed = (message: string) => { setNotice(message); setRefresh(n => n + 1); };

  return <>
    <h1>Members</h1>
    {error && <p role="alert" className="mb-4">{error} <button onClick={() => setRefresh(n => n + 1)}>Retry</button></p>}
    {notice && <p role="status" className="notice mb-4">{notice}</p>}
    {!overview && !error && <p role="status">Loading…</p>}
    {overview?.canCorrect && <ImportPanel user={user} onImported={changed} />}
    {overview && <RenewalsPanel key={refresh} user={user} onChanged={changed} />}
    {overview && <LettersPanel key={`letters-${refresh}`} user={user} onChanged={changed} />}
    {overview && <MemberReview user={user} overview={overview} onChanged={changed} />}
    {overview && <ProfileRequests user={user} refresh={refresh} onChanged={changed} />}
    {overview && <Register key={refresh} user={user} />}
    {overview?.canCorrect && <HistoryImportPanel user={user} kind="attendance" />}
    {history.length > 0 && <section className="mt-6" aria-labelledby="history-heading">
      <h2 id="history-heading">Recent imports</h2>
      <ul className="panel divide-y divide-slate-200">{history.map(b => <li key={b.id} className="break-words py-3 first:pt-0 last:pb-0">
        <strong>{sources[b.source]} · {b.completed ? "Complete" : "In progress"}</strong>
        <p>{b.totals.imported} added · {b.totals.existing} already present · {b.totals.held} set aside for review</p>
        <p className="text-sm text-slate-600">Started by {b.actor} · updated {formatKampalaDateTime(b.at)}</p>
      </li>)}</ul>
    </section>}
  </>;
}

function Register({ user }: { user: User }) {
  const [request, setRequest] = useState<{ query: string; after?: string }>({ query: "" });
  const [page, setPage] = useState<Page>();
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let current = true;
    void user.getIdToken().then(token => memberPage(token, request.query, request.after)).then(r => {
      if (!current) return;
      if (!r.ok) { setError(r.message); return; }
      setError("");
      setPage(prev => request.after && prev ? { ...r.value, items: [...prev.items, ...r.value.items] } : r.value);
    }).catch(() => { if (current) setError("Could not open the register. Try again."); })
      .finally(() => { if (current) setBusy(false); });
    return () => { current = false; };
  }, [user, request]);

  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // Clear the previous list so nobody acts on results from an earlier search.
    setBusy(true); setPage(undefined);
    setRequest({ query: String(new FormData(event.currentTarget).get("query") ?? "").trim() });
  }

  return <section className="panel mt-6" aria-labelledby="register-heading">
    <h2 id="register-heading">Member register</h2>
    <form onSubmit={search} className="mb-4 grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto_auto] sm:items-end">
      <label>Name, email or Global ID<input name="query" maxLength={254} autoComplete="off" /></label>
      <button type="submit" disabled={busy}>Search</button>
      {request.query && <button type="button" onClick={e => {
        (e.currentTarget.form?.elements.namedItem("query") as HTMLInputElement).value = "";
        setBusy(true); setPage(undefined); setRequest({ query: "" });
      }}>Show all</button>}
    </form>
    {error && <p role="alert">{error}</p>}
    {busy && !page && <p role="status">{request.query ? "Searching…" : "Loading the register…"}</p>}
    {page && page.items.length === 0 && <p>{request.query ? "No member matches that search." : "No members have been added yet. Import a file to start the register."}</p>}
    {page && page.items.length > 0 && <ul className="divide-y divide-slate-200" aria-label="Members">{page.items.map(m =>
      <li key={m.id} className="grid gap-1 py-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:gap-x-6">
        <div className="min-w-0 break-words">
          <p className="font-semibold">{m.name || "Name not recorded"}</p>
          <p className="text-sm">{m.globalId ? <>Global ID <span className="font-mono">{m.globalId}</span></> : "No Global ID yet"}
            {m.category && <> · {m.category}</>}{m.organisation && <> · {m.organisation}</>}</p>
          <p className="text-sm text-slate-600">{[m.email, m.phone].filter(Boolean).join(" · ") || "No contact details"}</p>
        </div>
        <div className="text-sm sm:text-right">
          <p><span className="tag">{memberStatuses[m.status] ?? m.status}</span></p>
          {m.paidThrough && <p>Paid through {formatKampalaDate(m.paidThrough + "T12:00:00+03:00")}</p>}
          <p className="text-slate-600">{registerSources[m.source]} · {m.sourceId}</p>
        </div>
      </li>)}</ul>}
    {page?.truncated && <p className="mt-3">Showing the first 50 matches. Refine the search to narrow it down.</p>}
    {page?.next && <button className="mt-4" disabled={busy} onClick={() => { setBusy(true); setRequest({ query: request.query, after: page.next! }); }}>
      Load more members</button>}
  </section>;
}
