"use client";

import { useEffect, useState, type FormEvent } from "react";
import { getApps, initializeApp } from "firebase/app";
import {
  browserSessionPersistence, connectAuthEmulator, getAuth, initializeAuth,
  onAuthStateChanged, signInWithEmailAndPassword, signOut, type Auth, type User,
} from "firebase/auth";
import { StaffAreas } from "./staff-areas";
import "./staff.css";

interface Config { projectId: string; apiKey: string; emulator?: string }

function staffAuth({ projectId, apiKey, emulator }: Config) {
  const existing = getApps().find(app => app.name === "staff-browser");
  if (existing) return getAuth(existing);
  const app = initializeApp({ projectId, apiKey }, "staff-browser");
  const auth = initializeAuth(app, { persistence: browserSessionPersistence });
  if (emulator) connectAuthEmulator(auth, `http://${emulator}`, { disableWarnings: true });
  return auth;
}

export function StaffPortal({ config }: { config: Config }) {
  const [session, setSession] = useState<{ auth: Auth; user: User | null }>();
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const auth = staffAuth(config);
    return onAuthStateChanged(auth, user => setSession({ auth, user }));
  }, [config]);

  async function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!session) return;
    const form = new FormData(event.currentTarget);
    setBusy(true); setNotice("");
    try {
      await signInWithEmailAndPassword(session.auth, String(form.get("email")).trim(), String(form.get("password")));
    } catch {
      setNotice("Sign-in failed. Check your staff email and password, then try again.");
    } finally { setBusy(false); }
  }

  if (!session) return <p role="status">Opening staff sign-in…</p>;
  if (!session.user) return (
    <section className="staff mx-auto max-w-md">
      <form onSubmit={login} className="panel grid gap-5 sm:p-10">
        <span className="logo-tile" aria-hidden="true">IIA</span>
        <div>
          <h1 className="!mb-1 !text-2xl">Staff sign-in</h1>
          <p className="text-slate-600">For IIA Uganda staff. Members use the member portal.</p>
        </div>
        <label>Staff email<input name="email" type="email" autoComplete="username" required /></label>
        <label>Password<input name="password" type="password" autoComplete="current-password" required /></label>
        <button className="primary py-3" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
        {notice && <p role="alert">{notice}</p>}
      </form>
    </section>
  );

  return <div className="staff">
    <div className="mb-8 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm print:hidden">
      <span className="flex min-w-0 items-center gap-3">
        <span className="grid h-9 w-9 flex-none place-items-center rounded-full bg-brand-100 font-semibold uppercase text-brand-900" aria-hidden="true">
          {session.user.email?.[0] ?? "?"}</span>
        <span className="min-w-0 leading-tight"><span className="block text-xs text-slate-500">Signed in as</span>
          <span className="block break-all text-sm font-medium">{session.user.email}</span></span>
      </span>
      <button onClick={() => { setNotice(""); void signOut(session.auth).catch(() => setNotice("Sign-out failed. Try again.")); }}>Sign out</button>
    </div>
    {notice && <p role="alert">{notice}</p>}
    <StaffAreas key={session.user.uid} user={session.user} />
  </div>;
}
