import "server-only";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import { staffAdmin } from "../firebase/staff-admin.ts";
import { WorkflowError } from "./error.ts";

export async function staffContext(token: string) {
  const app = staffAdmin();
  if (typeof token !== "string" || !token) throw new WorkflowError("Sign in to continue.");
  const identity = await getAuth(app).verifyIdToken(token, true).catch((error: unknown) => {
    const code = (error as { code?: string }).code;
    if (["auth/id-token-expired", "auth/id-token-revoked", "auth/argument-error", "auth/invalid-id-token",
         "auth/user-disabled", "auth/user-not-found"].includes(code ?? "")) {
      throw new WorkflowError("Your sign-in has expired. Sign in again.");
    }
    throw error;
  });
  const db = getFirestore(app);
  return { db, identity, access: db.collection("staffAccess").doc(identity.uid) };
}
