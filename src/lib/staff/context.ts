import "server-only";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import { adminApp } from "../firebase/admin.ts";
import type { Actor } from "../../features/access/model.ts";
import { WorkflowError } from "./error.ts";

const signedOutCodes = new Set(["auth/id-token-expired", "auth/id-token-revoked", "auth/argument-error",
  "auth/invalid-id-token", "auth/user-disabled", "auth/user-not-found"]);

/** Verifies a Firebase ID token, checking it has not been revoked. Expired sign-ins become a WorkflowError. */
export async function verifiedIdentity(token: string) {
  const app = adminApp();
  if (typeof token !== "string" || !token) throw new WorkflowError("Sign in to continue.");
  const identity = await getAuth(app).verifyIdToken(token, true).catch((error: unknown) => {
    if (signedOutCodes.has((error as { code?: string }).code ?? "")) {
      throw new WorkflowError("Your sign-in has expired. Sign in again.");
    }
    throw error;
  });
  return { app, identity };
}

/** Verifies the caller's ID token. Permission checks happen in each feature, inside its transaction. */
export async function staffContext(token: string) {
  const { app, identity } = await verifiedIdentity(token);
  const db = getFirestore(app);
  const actor: Actor = { uid: identity.uid, email: identity.email ?? null };
  return { app, db, identity, actor, access: db.collection("staffAccess").doc(identity.uid) };
}

export type StaffContext = Awaited<ReturnType<typeof staffContext>>;
