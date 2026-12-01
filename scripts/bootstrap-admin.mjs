/**
 * Gives the first permanent administrator access in a new Firebase project.
 * After that, administrators manage staff from the Staff access workspace.
 *
 *   FIREBASE_PROJECT_ID=<project> npm run staff:bootstrap -- person@iia.example
 *
 * Uses application default credentials (gcloud auth application-default login)
 * or FIREBASE_CLIENT_EMAIL / FIREBASE_PRIVATE_KEY. The person must already have
 * a Firebase Authentication account. Refuses to run when a permanent
 * administrator already exists.
 */
import { cert, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { FieldValue, getFirestore } from "firebase-admin/firestore";

const email = process.argv[2]?.trim().toLowerCase();
const projectId = process.env.FIREBASE_PROJECT_ID;
if (!email || !projectId) {
  console.error("Usage: FIREBASE_PROJECT_ID=<project> npm run staff:bootstrap -- <email>");
  process.exit(1);
}
const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
const privateKey = process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, "\n");
const app = initializeApp({ projectId, ...(clientEmail && privateKey ? { credential: cert({ projectId, clientEmail, privateKey }) } : {}) });
const db = getFirestore(app);
const user = await getAuth(app).getUserByEmail(email);
const actor = { uid: "bootstrap-script", email: null };

await db.runTransaction(async tx => {
  const staff = await tx.get(db.collection("staffAccess").limit(200));
  if (staff.docs.some(doc => doc.get("roles.administrator") && doc.get("roles.administrator.expiresAt") === null)) {
    throw new Error("A permanent administrator already exists. Use the Staff access workspace instead.");
  }
  tx.set(db.collection("staffAccess").doc(user.uid), {
    email, roles: { administrator: { expiresAt: null, grantedAt: FieldValue.serverTimestamp(), grantedBy: actor } },
    updatedAt: FieldValue.serverTimestamp(),
  }, { merge: true });
  tx.create(db.collection("activityLog").doc(), {
    area: "staff", action: "staff.bootstrap", target: user.uid, actor, at: FieldValue.serverTimestamp(),
    summary: `Gave ${email} System administrator access with no end date (initial setup)`,
  });
});
console.log(`${email} is now a permanent administrator of ${projectId}.`);
