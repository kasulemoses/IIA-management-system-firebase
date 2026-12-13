import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import { getStorage } from "firebase-admin/storage";
import { adminApp } from "../../src/lib/firebase/admin.ts";
import {
  myApplication, removeDocument, requestApplicationLink, saveApplication, submitApplication, uploadDocument,
} from "../../src/features/applications/service.ts";
import { approvePayment, recordPayment } from "../../src/features/payments/service.ts";
import { addMemberWithEmail } from "../support/events.mjs";
import { idToken, idTokenFromLink, portalLinkFor, signInWith } from "../support/staff.mjs";
import { completeFields } from "../support/applications.mjs";

const projectId = "demo-iia-uganda";
if (process.env.FIRESTORE_EMULATOR_HOST !== "127.0.0.1:8080" || process.env.FIREBASE_AUTH_EMULATOR_HOST !== "127.0.0.1:9099" ||
    process.env.FIREBASE_STORAGE_EMULATOR_HOST !== "127.0.0.1:9199") {
  throw new Error("Run this suite using the documented Firebase emulators:exec command.");
}
process.env.FIREBASE_PROJECT_ID = projectId;
process.env.SITE_URL = "https://members.example.test";
const run = randomUUID().slice(0, 8);
const app = adminApp();
const db = getFirestore(app);
const bucket = getStorage(app).bucket();
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Kampala" }).format(new Date());
const pdf = name => new File([new TextEncoder().encode("%PDF-1.7\n% test " + name)], name, { type: "application/pdf" });
const jpeg = name => new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 1, 2, 3])], name, { type: "image/jpeg" });

async function applicantToken(email) {
  await requestApplicationLink(email);
  const { link } = await portalLinkFor(app, email, "application.signIn");
  assert.ok(link?.startsWith("https://members.example.test/apply?"), "the link returns to the application page");
  return idTokenFromLink(email, link);
}

test("applicants save, upload, submit and receive a joining-fee invoice that payment approval settles", async () => {
  process.env.IIA_APPLICATION_FEE_UGX = "500000";
  const officer = await signInWith(app, "membership", { membershipOfficer: null }, run);
  const finance = await signInWith(app, "finance", { financeOfficer: null }, run);
  const manager = await signInWith(app, "manager", { management: null }, run);
  const email = `sarah-${run}@example.test`;
  const token = await applicantToken(email);

  // Only someone who opened an emailed link can apply.
  const password = randomUUID();
  await getAuth(app).createUser({ email: `unverified-${run}@example.test`, password });
  await assert.rejects(myApplication(await idToken(`unverified-${run}@example.test`, password)), /Open the link we emailed you/);

  const fresh = await myApplication(token);
  assert.deepEqual([fresh.state, fresh.email, fresh.feeUgx, fresh.fields.fullName, fresh.invoice], ["draft", email, 500000, "", null]);

  // A half-finished draft saves; submitting names what is missing.
  await saveApplication(token, { fullName: "Sarah Nakato", employer: "Example Audit Ltd" });
  assert.equal((await myApplication(token)).fields.employer, "Example Audit Ltd");
  await assert.rejects(submitApplication(token), /Enter your date of birth\..*Upload your passport-size photo\./s);

  // Documents are checked by content; a replaced file leaves no old copy behind.
  await assert.rejects(uploadDocument(token, "photo", pdf("photo.pdf")), /upload a JPEG or PNG file/);
  await assert.rejects(uploadDocument(token, "passport", jpeg("x.jpg")), /Choose which document/);
  await uploadDocument(token, "photo", jpeg("first.jpg"));
  await uploadDocument(token, "photo", jpeg("second.jpg"));
  await uploadDocument(token, "academicCertificate", pdf("degree.pdf"));
  await uploadDocument(token, "refereeLetter", pdf("reference.pdf"));
  await uploadDocument(token, "cv", pdf("cv.pdf"));
  await removeDocument(token, "cv");
  const uid = (await getAuth(app).getUserByEmail(email)).uid;
  const [files] = await bucket.getFiles({ prefix: `applications/${uid}/` });
  assert.deepEqual(files.map(f => f.name.split("/").pop().split("-")[0]).sort(), ["academicCertificate", "photo", "refereeLetter"]);
  const view = await myApplication(token);
  assert.equal(view.documents.photo.name, "second.jpg");
  assert.equal(view.documents.cv, undefined);

  // Applications stay closed while no fee is configured.
  await saveApplication(token, completeFields());
  delete process.env.IIA_APPLICATION_FEE_UGX;
  await assert.rejects(submitApplication(token), /not open yet/);
  process.env.IIA_APPLICATION_FEE_UGX = "500000";

  const submitted = await submitApplication(token);
  assert.match(submitted.invoiceNumber, /^INV-\d{4}-\d{6}$/);
  assert.equal(submitted.amountUgx, 500000);
  const invoice = await db.doc(`invoices/${submitted.invoiceNumber}`).get();
  assert.deepEqual([invoice.get("totalUgx"), invoice.get("source"), invoice.get("billTo.email")],
    [500000, { type: "membershipApplication", applicationId: uid }, email]);
  const after = await myApplication(token);
  assert.deepEqual([after.state, after.invoice.number, after.invoice.status, after.invoice.path], ["submitted", submitted.invoiceNumber, "unpaid", submitted.invoicePath]);
  await assert.rejects(saveApplication(token, completeFields()), /can no longer be changed/);
  await assert.rejects(uploadDocument(token, "cv", pdf("late.pdf")), /can no longer be changed/);
  await assert.rejects(submitApplication(token), /can no longer be changed/);

  const mail = async to => (await db.collection("mail").where("to", "==", to).get()).docs.map(d => d.get("category"));
  assert.ok((await mail(email)).includes("application.submitted"));
  assert.ok((await mail(officer.email)).includes("application.staffAlert"), "the Membership officer is told");
  const logged = await db.collection("activityLog").where("target", "==", uid).get();
  assert.ok(logged.docs.some(d => d.get("action") === "application.submit"));

  // Paying the joining fee marks the application paid.
  const payment = await recordPayment(finance.token, {
    invoiceNumber: submitted.invoiceNumber, method: "bank", reference: "APP-" + run, amountUgx: 500000, paidOn: today, notes: "",
  });
  const { receiptNumber } = await approvePayment(manager.token, payment.id);
  assert.equal((await db.doc(`applications/${uid}`).get()).get("payment.status"), "paid");
  assert.equal((await db.doc(`receipts/${receiptNumber}`).get()).get("category"), "applications");
  assert.equal((await myApplication(token)).invoice.status, "paid");
});

test("former members are pointed to reinstatement instead of applying again", async () => {
  process.env.IIA_APPLICATION_FEE_UGX = "500000";
  const email = `former-${run}@example.test`;
  await addMemberWithEmail(app, { globalId: "FM-" + run, email, status: "expired" });
  const token = await applicantToken(email);
  await saveApplication(token, completeFields());
  for (const kind of ["academicCertificate", "refereeLetter"]) await uploadDocument(token, kind, pdf(kind + ".pdf"));
  await uploadDocument(token, "photo", jpeg("me.jpg"));
  await assert.rejects(submitApplication(token), /Former members are reinstated/);
  assert.equal((await myApplication(token)).state, "draft");
});
