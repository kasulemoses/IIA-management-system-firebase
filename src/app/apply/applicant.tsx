"use client";

import { useEffect, useState, type FormEvent } from "react";
import { isSignInWithEmailLink, onAuthStateChanged, signInWithEmailLink, signOut, type Auth, type User } from "firebase/auth";
import { emailLinkAuth, linkError, type BrowserConfig } from "@/lib/auth/email-link-client";
import { sendApplicationLink } from "./actions";
import { ApplicationHome } from "./application-form";

/** Remembers which address a link was sent to, so opening it on the same device signs straight in. */
const emailKey = "iia.applicantEmail";

export function Applicant({ config }: { config: BrowserConfig }) {
  const [session, setSession] = useState<{ auth: Auth; user: User | null; link: string | null }>();
  const [notice, setNotice] = useState("");

  useEffect(() => {
    const auth = emailLinkAuth(config, "applicant-browser");
    const href = window.location.href;
    let link: string | null = null;
    if (isSignInWithEmailLink(auth, href)) {
      // Remove the one-time code from the address bar and history straight away.
      window.history.replaceState(null, "", "/apply");
      const remembered = localStorage.getItem(emailKey);
      if (remembered) {
        void signInWithEmailLink(auth, remembered, href)
          .then(() => localStorage.removeItem(emailKey))
          .catch(e => setNotice(linkError(e)));
      } else link = href;
    }
    return onAuthStateChanged(auth, user => setSession(prev => ({ auth, user, link: user ? null : prev?.link ?? link })));
  }, [config]);

  if (!session) return <p role="status">Opening your application…</p>;
  if (session.user) return <ApplicationHome user={session.user} onSignOut={() => void signOut(session.auth)} />;
  if (session.link) return <ConfirmEmail auth={session.auth} link={session.link}
    onFailed={message => { setSession({ ...session, link: null }); setNotice(message); }} />;
  return <RequestLink key={notice} notice={notice} />;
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
      const r = await sendApplicationLink(email);
      if (r.ok) { localStorage.setItem(emailKey, email.toLowerCase()); setSentTo(email); } else setError(r.message);
    } catch { setError("We could not send a link just now. Try again in a minute."); }
    finally { setBusy(false); }
  }

  return <section className="card mx-auto max-w-xl p-6 sm:p-10">
    <span className="logo-tile" aria-hidden="true">IIA</span>
    <h1 className="mt-6 text-2xl font-semibold tracking-tight">Apply for IIA Uganda membership</h1>
    {sentTo ? <div role="status" className="mt-4">
      <h2 className="text-lg font-semibold text-brand-900">Check your email</h2>
      <p className="mt-2">We have sent a link to <strong className="break-words">{sentTo}</strong>. Open it to start your application.
        It works once and expires after a short time.</p>
      <p className="mt-2 text-sm text-slate-600">No email after a few minutes? Check your spam folder, or ask for another link.</p>
      <button className="btn mt-6 w-full" onClick={() => setSentTo("")}>Use a different email</button>
    </div> : <>
      <p className="mt-2 text-slate-600">Enter your email address to start or continue an application. We will email you a link;
        there is no password. Your answers are saved as you go, so you can come back to finish.</p>
      <ul className="mt-4 list-disc space-y-1 pl-5 text-sm text-slate-700">
        <li>At least one year of audit, risk or control experience.</li>
        <li>Have ready: a passport-size photo, your highest academic certificate and a reference letter from your supervisor (PDF).</li>
        <li>A joining fee invoice is issued when you submit.</li>
      </ul>
      <form onSubmit={request} className="registration mt-6 grid gap-4">
        <label>Email address<input name="email" type="email" required autoComplete="email" maxLength={254} disabled={busy} /></label>
        {error && <p role="alert" className="font-semibold text-red-700">{error}</p>}
        <button className="btn btn-primary w-full py-3" disabled={busy}>{busy ? "Sending…" : "Email me a link to apply"}</button>
      </form>
      <p className="mt-6 border-t border-slate-200 pt-5 text-center text-sm text-slate-600">Already a member? <a className="font-semibold text-brand-800 hover:text-brand-950" href="/portal">Member portal</a></p>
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

  return <section className="card mx-auto max-w-md p-6 sm:p-10">
    <span className="logo-tile" aria-hidden="true">IIA</span>
    <h1 className="mt-6 text-2xl font-semibold tracking-tight">Confirm your email</h1>
    <p className="mt-2 text-slate-600">For your security, enter the email address this link was sent to.</p>
    <form onSubmit={confirm} className="registration mt-6 grid gap-4">
      <label>Email address<input name="email" type="email" required autoComplete="email" disabled={busy} /></label>
      {error && <p role="alert" className="font-semibold text-red-700">{error}</p>}
      <button className="btn btn-primary w-full py-3" disabled={busy}>Continue</button>
    </form>
  </section>;
}
