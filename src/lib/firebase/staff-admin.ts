import "server-only";
import { cert, getApps, initializeApp } from "firebase-admin/app";

export function staffAdmin() {
  const projectId = process.env.FIREBASE_PROJECT_ID;
  if (!projectId) throw new Error("Firebase project is missing.");
  const authEmulator = process.env.FIREBASE_AUTH_EMULATOR_HOST;
  const firestoreEmulator = process.env.FIRESTORE_EMULATOR_HOST;
  if ((authEmulator || firestoreEmulator) &&
      (process.env.VERCEL || !projectId.startsWith("demo-") ||
       !authEmulator || !firestoreEmulator ||
       ![authEmulator, firestoreEmulator].every(host => /^127\.0\.0\.1:\d+$/.test(host)))) {
    throw new Error("Staff emulation requires both local emulators and a demo project.");
  }
  const existing = getApps().find(app => app.name === "staff-management");
  if (existing) return existing;
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
  const privateKey = process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, "\n");
  if (Boolean(clientEmail) !== Boolean(privateKey)) throw new Error("Incomplete Firebase credentials.");
  return initializeApp({
    projectId,
    ...(clientEmail && privateKey ? { credential: cert({ projectId, clientEmail, privateKey }) } : {}),
  }, "staff-management");
}
