"use client";

import { useEffect, useState, type FormEvent } from "react";
import type { User } from "firebase/auth";
import { LetterStatusBadge } from "@/features/letters/status-badge";
import { formatKampalaDate } from "@/lib/format/dates";
import { getLetters, withdrawGoodStanding } from "./member-actions";

type Letters = Extract<Awaited<ReturnType<typeof getLetters>>, { ok: true }>["value"];
const day = (value: string) => formatKampalaDate(value + "T12:00:00+03:00");

/** Recently issued letters of good standing; the Membership office can withdraw one. */
export function LettersPanel({ user, onChanged }: { user: User; onChanged: (message: string) => void }) {
  const [letters, setLetters] = useState<Letters>();
  const [error, setError] = useState("");
  const [withdrawing, setWithdrawing] = useState<string>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let current = true;
    void user.getIdToken().then(getLetters).then(r => {
      if (!current) return;
      if (r.ok) setLetters(r.value); else setError(r.message);
    }).catch(() => { if (current) setError("Could not load letters of good standing. Try again."); });
    return () => { current = false; };
  }, [user]);

  async function withdraw(event: FormEvent<HTMLFormElement>, number: string) {
    event.preventDefault();
    const reason = String(new FormData(event.currentTarget).get("reason") ?? "");
    setBusy(true); setError("");
    try {
      const r = await withdrawGoodStanding(await user.getIdToken(), number, reason);
      if (r.ok) onChanged(`Letter ${number} withdrawn. The member has been told.`); else setError(r.message);
    } catch { setError("Could not withdraw the letter. Check your connection and try again."); }
    finally { setBusy(false); }
  }

  if (!letters) return error ? <p role="alert" className="mt-6">{error}</p> : null;
  return <section className="panel mt-6" aria-labelledby="letters-heading">
    <h2 id="letters-heading">Letters of good standing</h2>
    <p className="text-sm text-slate-600">Members get these from the portal while they are paid up. Anyone can check one at /verify.</p>
    {error && <p role="alert" className="mt-3">{error}</p>}
    {letters.letters.length === 0
      ? <p className="mt-4">No letters have been issued yet.</p>
      : <ul className="mt-4 divide-y divide-slate-200">{letters.letters.map(letter => <li key={letter.number} className="py-3 first:pt-0 last:pb-0">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="min-w-0 break-words"><span className="font-mono font-semibold">{letter.number}</span> · {letter.name}</p>
          <LetterStatusBadge status={letter.status} />
        </div>
        <p className="break-words text-sm text-slate-600">
          {letter.issuedAt ? `Issued ${formatKampalaDate(letter.issuedAt)} · ` : ""}valid until {day(letter.validUntil)} · {letter.addressee || "To whom it may concern"}</p>
        {letter.withdrawnReason && <p className="break-words text-sm">Withdrawn: {letter.withdrawnReason}</p>}
        {letters.canWithdraw && !letter.withdrawnReason && (withdrawing === letter.number
          ? <form className="mt-2 grid gap-2" onSubmit={e => void withdraw(e, letter.number)}>
            <label className="grid gap-1 text-sm">Reason for withdrawing {letter.number}
              <input name="reason" required minLength={5} maxLength={300} /></label>
            <div className="flex flex-wrap gap-2">
              <button disabled={busy}>{busy ? "Withdrawing…" : "Withdraw letter"}</button>
              <button type="button" onClick={() => setWithdrawing(undefined)}>Cancel</button>
            </div>
          </form>
          : <button className="mt-2" onClick={() => setWithdrawing(letter.number)}>Withdraw…</button>)}
      </li>)}</ul>}
  </section>;
}
