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
