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
    <section className="staff max-w-md">
      <h1>Staff sign-in</h1>
      <form onSubmit={login} className="panel grid gap-5">
        <label>Staff email<input name="email" type="email" autoComplete="username" required /></label>
        <label>Password<input name="password" type="password" autoComplete="current-password" required /></label>
        <button className="primary" disabled={busy}>Sign in</button>
        {notice && <p role="alert">{notice}</p>}
      </form>
    </section>
  );

  return <div className="staff">
    <div className="mb-6 flex flex-wrap items-center justify-between gap-3 border-b border-stone-300 pb-4 print:hidden">
      <span>{session.user.email}</span>
      <button onClick={() => { setNotice(""); void signOut(session.auth).catch(() => setNotice("Sign-out failed. Try again.")); }}>Sign out</button>
    </div>
    {notice && <p role="alert">{notice}</p>}
    <StaffAreas key={session.user.uid} user={session.user} />
  </div>;
}
