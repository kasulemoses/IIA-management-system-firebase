import { getApps, initializeApp } from "firebase/app";
import { browserLocalPersistence, connectAuthEmulator, getAuth, initializeAuth } from "firebase/auth";

export interface BrowserConfig { projectId: string; apiKey: string; emulator?: string }

/** A separate Firebase app per sign-in area, so member, applicant and staff sessions never mix. */
export function emailLinkAuth({ projectId, apiKey, emulator }: BrowserConfig, name: string) {
  const existing = getApps().find(app => app.name === name);
  if (existing) return getAuth(existing);
  const auth = initializeAuth(initializeApp({ projectId, apiKey }, name), { persistence: browserLocalPersistence });
  if (emulator) connectAuthEmulator(auth, `http://${emulator}`, { disableWarnings: true });
  return auth;
}

/** Plain-language reasons an email sign-in link did not work. */
export function linkError(error: unknown): string {
  const code = (error as { code?: string })?.code ?? "";
  if (code === "auth/invalid-email") return "That is not the address this link was sent to. Enter the email you asked the link for.";
  if (code === "auth/invalid-action-code" || code === "auth/expired-action-code") {
    return "This sign-in link has expired or has already been used. Ask for a new one below.";
  }
  return "Sign-in did not complete. Ask for a new link below.";
}
