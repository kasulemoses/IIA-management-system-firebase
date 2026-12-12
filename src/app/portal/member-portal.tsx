"use client";

import { useEffect, useState, type FormEvent } from "react";
import { getApps, initializeApp } from "firebase/app";
import {
  browserLocalPersistence, connectAuthEmulator, getAuth, initializeAuth, isSignInWithEmailLink, onAuthStateChanged,
  signInWithEmailLink, signOut, type Auth, type User,
} from "firebase/auth";
import { formatEventSchedule, formatUgx } from "@/features/events/event-time";
import { memberStatuses } from "@/features/members/model";
import { standing, type PortalDocument } from "@/features/portal/model";
import { paymentLabels } from "@/features/registrations/model";
import { formatKampalaDate } from "@/lib/format/dates";
import { confirmNewEmail, getMyPortal, openDocument, sendSignInLink } from "./actions";
import { ProfileEditor, RequestBanner } from "./profile-editor";

interface Config { projectId: string; apiKey: string; emulator?: string }
type Portal = Extract<Awaited<ReturnType<typeof getMyPortal>>, { ok: true }>["value"];

/** Remembers which address a link was sent to, so opening it on the same device signs straight in. */
const emailKey = "iia.portalEmail";

function memberAuth({ projectId, apiKey, emulator }: Config) {
  const existing = getApps().find(app => app.name === "member-browser");
  if (existing) return getAuth(existing);
  const auth = initializeAuth(initializeApp({ projectId, apiKey }, "member-browser"), { persistence: browserLocalPersistence });
  if (emulator) connectAuthEmulator(auth, `http://${emulator}`, { disableWarnings: true });
  return auth;
}

function linkError(error: unknown): string {
  const code = (error as { code?: string })?.code ?? "";
  if (code === "auth/invalid-email") return "That is not the address this link was sent to. Enter the email you asked the link for.";
  if (code === "auth/invalid-action-code" || code === "auth/expired-action-code") {
    return "This sign-in link has expired or has already been used. Ask for a new one below.";
  }
  return "Sign-in did not complete. Ask for a new link below.";
}

export function MemberPortal({ config }: { config: Config }) {
  // `link` is a sign-in link opened on a device that does not know which address it was sent to.
  const [session, setSession] = useState<{ auth: Auth; user: User | null; link: string | null }>();
  const [notice, setNotice] = useState("");
  const [confirmation, setConfirmation] = useState<{ ok: boolean; text: string }>();

  useEffect(() => {
    const auth = memberAuth(config);
    const href = window.location.href;
    let link: string | null = null;
    const confirmToken = new URL(href).searchParams.get("confirmEmail");
    if (confirmToken) {
      // The confirmation code is single-use; keep it out of the address bar and history.
      window.history.replaceState(null, "", "/portal");
      void confirmNewEmail(confirmToken)
        .then(r => setConfirmation(r.ok
          ? { ok: true, text: `${r.value.email} is confirmed. The Membership officer will review the change and email you the outcome.` }
          : { ok: false, text: r.message }))
        .catch(() => setConfirmation({ ok: false, text: "Could not confirm the new email. Open the link again." }));
    }
    if (isSignInWithEmailLink(auth, href)) {
      // Remove the one-time code from the address bar and history straight away.
      window.history.replaceState(null, "", "/portal");
      const remembered = localStorage.getItem(emailKey);
      if (remembered) {
        void signInWithEmailLink(auth, remembered, href)
          .then(() => localStorage.removeItem(emailKey))
          .catch(e => setNotice(linkError(e)));
      } else link = href;
    }
    return onAuthStateChanged(auth, user => setSession(prev => ({ auth, user, link: user ? null : prev?.link ?? link })));
  }, [config]);

  const banner = confirmation && <p role={confirmation.ok ? "status" : "alert"}
    className={`mb-6 rounded-lg border p-4 font-semibold ${confirmation.ok ? "border-teal-700 bg-white text-teal-900" : "border-orange-300 bg-orange-50 text-orange-900"}`}>
    {confirmation.text}</p>;
  if (!session) return <>{banner}<p role="status">Opening the member portal…</p></>;
  if (session.user) return <>{banner}<PortalHome user={session.user} onSignOut={() => void signOut(session.auth)} /></>;
  if (session.link) return <>{banner}<ConfirmEmail auth={session.auth} link={session.link}
    onFailed={message => { setSession({ ...session, link: null }); setNotice(message); }} /></>;
  return <>{banner}<RequestLink key={notice} notice={notice} /></>;
}

function RequestLink({ notice }: { notice: string }) {
  const [sentTo, setSentTo] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(notice);

  async function request(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const email = String(new FormData(event.currentTarget).get("email") ?? "").trim();
    setBusy(true); setError("");
    try {
      const r = await sendSignInLink(email);
      if (r.ok) { localStorage.setItem(emailKey, email.toLowerCase()); setSentTo(email); } else setError(r.message);
    } catch { setError("We could not send a link just now. Try again in a minute."); }
    finally { setBusy(false); }
  }

  return <section className="mx-auto max-w-lg">
    <h1 className="text-3xl font-semibold tracking-tight">Member portal</h1>
    {sentTo ? <div role="status" className="mt-6 rounded-lg border border-teal-700 bg-white p-6">
      <h2 className="text-xl font-semibold text-teal-900">Check your email</h2>
      <p className="mt-2">If <strong className="break-words">{sentTo}</strong> is the address IIA Uganda holds for your membership,
        a sign-in link is on its way. It works once and expires after a short time.</p>
      <p className="mt-2 text-sm text-stone-600">No email after a few minutes? Check your spam folder, or contact IIA Uganda to confirm the address on your record.</p>
      <button className="mt-4 rounded border border-teal-900 px-4 py-2 font-semibold text-teal-900" onClick={() => setSentTo("")}>Use a different email</button>
    </div> : <>
      <p className="mt-3">Sign in with the email address IIA Uganda holds for your membership. We will email you a sign-in link; there is no password to remember.</p>
      <form onSubmit={request} className="registration mt-6 grid gap-4">
        <label>Email address<input name="email" type="email" required autoComplete="email" maxLength={254} disabled={busy} /></label>
        {error && <p role="alert" className="font-semibold text-orange-800">{error}</p>}
        <div><button className="rounded bg-teal-900 px-5 py-2.5 font-semibold text-white disabled:opacity-60" disabled={busy}>
          {busy ? "Sending…" : "Email me a sign-in link"}</button></div>
      </form>
    </>}
  </section>;
}

/** A link opened on a different device or browser: ask which address it was sent to. */
function ConfirmEmail({ auth, link, onFailed }: { auth: Auth; link: string; onFailed: (message: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const email = String(new FormData(event.currentTarget).get("email") ?? "").trim();
    setBusy(true); setError("");
    try { await signInWithEmailLink(auth, email, link); }
    catch (e) {
      const message = linkError(e);
      if ((e as { code?: string })?.code === "auth/invalid-email") setError(message); else onFailed(message);
    } finally { setBusy(false); }
  }

  return <section className="mx-auto max-w-lg">
    <h1 className="text-3xl font-semibold tracking-tight">Confirm your email</h1>
    <p className="mt-3">For your security, enter the email address this sign-in link was sent to.</p>
    <form onSubmit={confirm} className="registration mt-6 grid gap-4">
      <label>Email address<input name="email" type="email" required autoComplete="email" disabled={busy} /></label>
      {error && <p role="alert" className="font-semibold text-orange-800">{error}</p>}
      <div><button className="rounded bg-teal-900 px-5 py-2.5 font-semibold text-white disabled:opacity-60" disabled={busy}>Sign in</button></div>
    </form>
  </section>;
}

function PortalHome({ user, onSignOut }: { user: User; onSignOut: () => void }) {
  const [portal, setPortal] = useState<Portal>();
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [saved, setSaved] = useState("");

  useEffect(() => {
    let current = true;
    void user.getIdToken().then(getMyPortal).then(r => {
      if (!current) return;
      if (r.ok) { setPortal(r.value); setError(""); } else setError(r.message);
    }).catch(() => { if (current) setError("Could not load your membership. Check your connection and try again."); });
    return () => { current = false; };
  }, [user, attempt]);

  const bar = <div className="mb-8 flex flex-wrap items-center justify-between gap-3 border-b border-stone-300 pb-4">
    <span className="break-words">Signed in as {user.email}</span>
    <button className="rounded border border-teal-900 px-3 py-1.5 text-teal-900" onClick={onSignOut}>Sign out</button>
  </div>;

  if (error) return <>{bar}<p role="alert">{error} <button className="underline" onClick={() => setAttempt(a => a + 1)}>Try again</button></p></>;
  if (!portal) return <>{bar}<p role="status">Loading your membership…</p></>;
  if (!portal.member) return <>{bar}
    <h1 className="text-3xl font-semibold tracking-tight">No membership found</h1>
    <p className="mt-3">We could not find an IIA Uganda membership for <strong className="break-words">{portal.email}</strong>.
      If you are a member, IIA Uganda may hold a different email address for you. Contact IIA Uganda to update it.</p>
  </>;

  const { member, events, history, request } = portal;
  const state = standing[member.status];
  const changed = (message: string) => { setSaved(message); setAttempt(a => a + 1); };
  const openRequest = request?.state === "awaitingEmail" || request?.state === "pendingReview";
  return <>
    {bar}
    <h1 className="break-words text-3xl font-semibold tracking-tight">{member.name || "Your membership"}</h1>
    {saved && <p role="status" className="mt-4 rounded-lg border border-teal-700 bg-white p-4 font-semibold text-teal-900">{saved}</p>}
    {request && <RequestBanner key={request.state + request.requestedAt} user={user} request={request} onChanged={changed} />}

    <section aria-labelledby="status-heading" className={`portal-status ${state.tone} mt-6`}>
      <h2 id="status-heading" className="text-sm font-semibold uppercase tracking-wide">Membership status</h2>
      <p className="mt-1 text-3xl font-bold">{state.title}</p>
      <p className="mt-2">{state.detail}</p>
      {member.paidThrough && <p className="mt-2 font-semibold">Paid through {formatKampalaDate(member.paidThrough + "T12:00:00+03:00")}</p>}
    </section>

    <section aria-labelledby="details-heading" className="mt-8 rounded-lg border border-stone-300 bg-white p-6">
      <h2 id="details-heading" className="text-xl font-semibold">Your details</h2>
      <dl className="mt-4 grid gap-x-8 gap-y-3 sm:grid-cols-2">
        {([
          ["IIA Global ID", member.globalId ?? "Awaiting IIA Global registration"],
          ["Category", member.category || "Not recorded"],
          ["Status", memberStatuses[member.status]],
          ["Email", member.email],
          ["Phone", member.phone || "Not recorded"],
          ["Organisation", member.organisation || "Not recorded"],
        ] as const).map(([label, value]) => <div key={label} className="min-w-0">
          <dt className="text-sm text-stone-600">{label}</dt>
          <dd className="break-words font-semibold">{value}</dd>
        </div>)}
      </dl>
      <ProfileEditor key={attempt} user={user} member={member} hasOpenRequest={openRequest} onSaved={changed} />
    </section>

    <section aria-labelledby="events-heading" className="mt-8">
      <h2 id="events-heading" className="text-xl font-semibold">Your events</h2>
      {events.length === 0
        ? <p className="mt-2">You have no event registrations under {member.email}. Registrations made with a different email address do not appear here.</p>
        : <ul className="mt-4 grid gap-3">{events.map(e => <MyEvent key={e.slug} user={user} event={e} />)}</ul>}
    </section>

    <HistorySections history={history} />
  </>;
}

function MyEvent({ user, event }: { user: User; event: Portal["events"][number] }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function open(kind: PortalDocument) {
    setBusy(true); setError("");
    try {
      const r = await openDocument(await user.getIdToken(), kind, event.slug);
      if (r.ok) window.location.assign(r.value); else setError(r.message);
    } catch { setError("Could not open the document. Try again."); }
    finally { setBusy(false); }
  }

  const button = "rounded border border-teal-900 px-3 py-1.5 text-sm font-semibold text-teal-900 disabled:opacity-60";
  return <li className="rounded-lg border border-stone-300 bg-white p-5" aria-label={event.title}>
    <p className="break-words font-semibold">{event.title}</p>
    <p className="text-sm text-stone-700">{formatEventSchedule(new Date(event.startsAt), new Date(event.endsAt))}</p>
    <p className="mt-1 text-sm">{event.ticketName} · {formatUgx(event.amountUgx)} · {paymentLabels[event.paymentStatus]}
      {event.checkedIn && " · Attended"}</p>
    <div className="mt-3 flex flex-wrap gap-2">
      <button className={button} disabled={busy} onClick={() => void open("ticket")}>Ticket</button>
      {event.invoiceNumber && <button className={button} disabled={busy} onClick={() => void open("invoice")}>Invoice {event.invoiceNumber}</button>}
      {event.hasReceipt && <button className={button} disabled={busy} onClick={() => void open("receipt")}>Receipt</button>}
    </div>
    {error && <p role="alert" className="mt-2 font-semibold text-orange-800">{error}</p>}
  </li>;
}

const day = (value: string) => formatKampalaDate(value + "T12:00:00+03:00");

/** Records brought over from the ERP and the Hostalite events app, shown only when there are some. */
function HistorySections({ history }: { history: Portal["history"] }) {
  const { payments, attendance } = history;
  return <>
    {payments.length > 0 && <section aria-labelledby="payments-heading" className="mt-8">
      <h2 id="payments-heading" className="text-xl font-semibold">Payment history</h2>
      <p className="mt-1 text-sm text-slate-600">Payments recorded in IIA Uganda&apos;s finance system before this portal.</p>
      <ul className="mt-4 divide-y divide-slate-200 rounded-lg border border-slate-300 bg-white" aria-label="Payment history">
        {payments.map(p => <li key={p.id} className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 px-5 py-3">
          <span className="min-w-0 break-words">
            <span className="font-semibold">{p.purpose}{p.period && <> · {p.period}</>}</span>
            <span className="block text-sm text-slate-600">{day(p.paidOn)}{p.method && <> · {p.method}</>} · ref. {p.reference}</span>
          </span>
          <span className="font-semibold tabular-nums">{formatUgx(p.amountUgx)}</span>
        </li>)}
      </ul>
    </section>}

    {attendance.length > 0 && <section aria-labelledby="past-heading" className="mt-8">
      <h2 id="past-heading" className="text-xl font-semibold">Past events</h2>
      <p className="mt-1 text-sm text-slate-600">Events recorded in the previous events system.</p>
      <ul className="mt-4 divide-y divide-slate-200 rounded-lg border border-slate-300 bg-white" aria-label="Past events">
        {attendance.map(a => <li key={a.id} className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 px-5 py-3">
          <span className="min-w-0 break-words">
            <span className="font-semibold">{a.eventTitle}</span>
            <span className="block text-sm text-slate-600">{day(a.eventDate)}</span>
          </span>
          <span className="text-sm">{a.attended === true ? "Attended" : a.attended === false ? "Did not attend" : "Registered"}
            {a.cpdHours !== null && a.attended !== false && <> · {a.cpdHours} CPD hours</>}</span>
        </li>)}
      </ul>
    </section>}
  </>;
}
