import { randomBytes } from "node:crypto";
import { initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";

if (process.env.VERCEL) throw new Error("This seed runs only with local demo emulators.");
process.env.FIREBASE_AUTH_EMULATOR_HOST = "127.0.0.1:9099";
process.env.FIRESTORE_EMULATOR_HOST = "127.0.0.1:8080";
const app = initializeApp({ projectId: "demo-iia-uganda" });
const auth = getAuth(app);

// One fictional account per role used by the current workspaces.
const accounts = [
  { name: "admin", role: "administrator" },
  { name: "events", role: "eventsOfficer" },
  { name: "editor", role: "websiteEditor" },
  { name: "membership", role: "membershipOfficer" },
];
for (const { name, role } of accounts) {
  const uid = `demo-${name}`;
  const email = `${name}@example.test`;
  const password = randomBytes(18).toString("base64url");
  try { await auth.createUser({ uid, email, password }); }
  catch (error) {
    if (error.code !== "auth/uid-already-exists" && error.code !== "auth/email-already-exists") throw error;
    await auth.updateUser(uid, { email, password });
  }
  await getFirestore(app).collection("staffAccess").doc(uid).set({
    email, roles: { [role]: { expiresAt: null, grantedAt: null, grantedBy: null } },
  });
  console.log(`Local demo ${role}: ${email}  ${password}`);
}
