"use client";

import { useEffect, useState, type FormEvent } from "react";
import type { User } from "firebase/auth";
import { LetterStatusBadge } from "@/features/letters/status-badge";
import { formatKampalaDate } from "@/lib/format/dates";
import { getMyLetters, openLetter, requestLetter } from "./actions";

type Letters = Extract<Awaited<ReturnType<typeof getMyLetters>>, { ok: true }>["value"];
const day = (value: string) => formatKampalaDate(value + "T12:00:00+03:00");

/** Letters of good standing: request one, and reopen earlier ones. */
export function LettersPanel({ user }: { user: User }) {
  const [letters, setLetters] = useState<Letters>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let current = true;
    void user.getIdToken().then(getMyLetters).then(r => {
      if (!current) return;
      if (r.ok) setLetters(r.value); else setError(r.message);
    }).catch(() => { if (current) setError("Could not load your letters. Reload the page to try again."); });
    return () => { current = false; };
  }, [user]);

  async function go(work: (token: string) => Promise<{ ok: true; value: string } | { ok: false; message: string }>) {
    setBusy(true); setError("");
    try {
      const r = await work(await user.getIdToken());
      if (r.ok) window.location.assign(r.value); else setError(r.message);
    } catch { setError("Could not open the letter. Check your connection and try again."); }
    finally { setBusy(false); }
  }

  function request(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const addressee = String(new FormData(event.currentTarget).get("addressee") ?? "");
    void go(async token => {
      const r = await requestLetter(token, addressee);
      return r.ok ? { ok: true, value: r.value.letterPath } : r;
    });
  }

  if (!letters) return error ? <p role="alert" className="mt-4 font-semibold text-red-700">{error}</p> : null;
  const { eligibility } = letters;
  return <section aria-labelledby="letters-heading" className="card mt-8 p-6">
    <h2 id="letters-heading" className="text-lg font-semibold">Letter of good standing</h2>
    <p className="mt-1 text-slate-600">Confirms that your subscription is paid and that you are bound by the IIA Code of Ethics.
      Anyone you give it to can check it online.</p>
    {eligibility.eligible
      ? <form onSubmit={request} className="registration mt-4 grid gap-3">
        <label className="grid gap-1"><span className="font-medium">Addressed to (optional)</span>
          <input name="addressee" maxLength={120} placeholder="For example: Human Resources, Example Bank Ltd" /></label>
        <p className="text-sm text-slate-600">Leave blank for &ldquo;To whom it may concern&rdquo;. The letter is valid until {day(eligibility.validUntil)}.</p>
        <button className="btn btn-primary justify-self-start" disabled={busy}>{busy ? "Preparing…" : "Get letter"}</button>
      </form>
      : <p className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-4">{eligibility.reason}</p>}
    {error && <p role="alert" className="mt-3 font-semibold text-red-700">{error}</p>}
    {letters.letters.length > 0 && <ul className="mt-6 divide-y divide-slate-200 border-t border-slate-200" aria-label="Your letters">
      {letters.letters.map(letter => <li key={letter.number} className="flex flex-wrap items-center justify-between gap-3 py-3">
        <div className="min-w-0">
          <p><span className="font-mono font-semibold">{letter.number}</span> <LetterStatusBadge status={letter.status} /></p>
          <p className="break-words text-sm text-slate-600">{letter.addressee || "To whom it may concern"} · valid until {day(letter.validUntil)}</p>
        </div>
        <button className="btn btn-sm" disabled={busy} onClick={() => void go(token => openLetter(token, letter.number))}>Open {letter.number}</button>
      </li>)}
    </ul>}
  </section>;
}
