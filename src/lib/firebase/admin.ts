import "server-only";
import { cert, getApps, initializeApp } from "firebase-admin/app";

export function adminApp() {
  const projectId = process.env.FIREBASE_PROJECT_ID;
  if (!projectId) throw new Error("Firebase project is missing.");
  const authEmulator = process.env.FIREBASE_AUTH_EMULATOR_HOST;
  const firestoreEmulator = process.env.FIRESTORE_EMULATOR_HOST;
  const storageEmulator = process.env.FIREBASE_STORAGE_EMULATOR_HOST;
  if ((authEmulator || firestoreEmulator || storageEmulator) &&
      (process.env.VERCEL || !projectId.startsWith("demo-") ||
       !authEmulator || !firestoreEmulator ||
       ![authEmulator, firestoreEmulator, ...(storageEmulator ? [storageEmulator] : [])].every(host => /^127\.0\.0\.1:\d+$/.test(host)))) {
    throw new Error("Server emulation requires both local emulators and a demo project.");
  }
  const existing = getApps().find(app => app.name === "server-admin");
  if (existing) return existing;
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
  const privateKey = process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, "\n");
  if (Boolean(clientEmail) !== Boolean(privateKey)) throw new Error("Incomplete Firebase credentials.");
  return initializeApp({
    projectId,
    // Application documents. Defaults to the project's standard bucket.
    storageBucket: process.env.FIREBASE_STORAGE_BUCKET || `${projectId}.appspot.com`,
    ...(clientEmail && privateKey ? { credential: cert({ projectId, clientEmail, privateKey }) } : {}),
  }, "server-admin");
}
