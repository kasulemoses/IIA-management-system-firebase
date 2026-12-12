import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { getAuth } from "firebase-admin/auth";
import { getFirestore, Timestamp } from "firebase-admin/firestore";

/** Stores staff roles the same way the application does. `roles` maps role → end Date or null. */
export async function assignRoles(app, uid, email, roles) {
  await getFirestore(app).doc("staffAccess/" + uid).set({
    email,
    roles: Object.fromEntries(Object.entries(roles).map(([role, until]) =>
      [role, { expiresAt: until ? Timestamp.fromDate(until) : null, grantedAt: null, grantedBy: null }])),
  });
}

/** Creates a disposable emulator account with the given roles and returns its ID token. */
export async function signInWith(app, label, roles = {}, runId = randomUUID()) {
  const email = `${label}-${runId}@example.test`;
  const password = randomUUID();
  const user = await getAuth(app).createUser({ email, password });
  if (Object.keys(roles).length) await assignRoles(app, user.uid, email, roles);
  return { uid: user.uid, email, token: await idToken(email, password) };
}

export async function idToken(email, password) {
  const response = await fetch("http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-key", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password, returnSecureToken: true }),
  });
  assert.equal(response.status, 200);
  return (await response.json()).idToken;
}

/** The newest sign-in link of `category` queued for `email` in the mail outbox, or null. */
export async function portalLinkFor(app, email, category = "portal.signIn") {
  const mail = await getFirestore(app).collection("mail").where("to", "==", email).get();
  const links = mail.docs.filter(d => d.get("category") === category)
    .sort((a, b) => b.get("queuedAt").toMillis() - a.get("queuedAt").toMillis())
    .map(d => d.get("message.text").match(/https?:\/\/\S+/)[0]);
  return { link: links[0] ?? null, count: links.length };
}

/** Completes email-link sign-in against the Auth emulator, as the browser does, and returns an ID token. */
export async function idTokenFromLink(email, link) {
  const oobCode = new URL(link).searchParams.get("oobCode");
  const response = await fetch("http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithEmailLink?key=demo-key", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, oobCode, returnSecureToken: true }),
  });
  const body = await response.json();
  return response.ok ? body.idToken : Promise.reject(new Error(body.error?.message ?? "sign-in failed"));
}
