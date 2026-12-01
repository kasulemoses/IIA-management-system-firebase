import "server-only";
import { getApps, initializeApp } from "firebase/app";
import { connectFirestoreEmulator, getFirestore } from "firebase/firestore/lite";

const appName = "public-event-directory";

export function publicFirestore() {
  const existing = getApps().find((app) => app.name === appName);
  if (existing) return getFirestore(existing);

  const projectId = process.env.FIREBASE_PROJECT_ID;
  const apiKey = process.env.FIREBASE_API_KEY;
  const emulator = process.env.FIRESTORE_EMULATOR_HOST;

  if (!projectId || (!emulator && !apiKey)) {
    throw new Error("Missing Firebase configuration for the public event directory.");
  }
  if (emulator && (!projectId.startsWith("demo-") || process.env.VERCEL)) {
    throw new Error("Use the emulator only with a local demo project.");
  }

  const endpoint = emulator ? new URL(`http://${emulator}`) : null;
  const db = getFirestore(initializeApp({ projectId, apiKey }, appName));
  if (endpoint) connectFirestoreEmulator(db, endpoint.hostname, Number(endpoint.port));
  return db;
}
