import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { getAuth } from "firebase-admin/auth";
import { FieldValue, Timestamp, getFirestore, type Firestore, type Transaction } from "firebase-admin/firestore";
import { getStorage } from "firebase-admin/storage";
import { adminApp } from "../../lib/firebase/admin.ts";
import { kampalaToday } from "../../lib/format/dates.ts";
import { recordActivity } from "../../lib/staff/activity.ts";
import { notificationsAddress, queueMail } from "../../lib/mail/outbox.ts";
import { siteUrl } from "../../lib/site-url.ts";
import { verifiedIdentity } from "../../lib/staff/context.ts";
import { WorkflowError } from "../../lib/staff/error.ts";
import { activeRoles, type StaffRole } from "../access/model.ts";
import { readStaffRecord } from "../access/store.ts";
import { formatUgx } from "../events/event-time.ts";
import type { InvoiceLine, InvoiceStatus } from "../invoices/model.ts";
import { mayResend, portalSignInUrl } from "../portal/model.ts";
import { formatInvoiceNumber, kampalaYear, normaliseEmail } from "../registrations/model.ts";
import {
  applicantCanEdit, applicationFee, applicationCategories, checkDocument, cleanFileName, documentKinds, emptyFields, isDocumentKind,
  missingDocuments, readDraft, submissionProblems,
  type ApplicationFields, type ApplicationState, type DocumentKind,
} from "./model.ts";

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const adminDate = (value: unknown) => value instanceof Timestamp ? value.toDate() : null;

/**
 * Sends a link that signs the applicant in, creating their account the first
 * time. The same link brings them back to finish a draft or to correct a
 * returned application (§4.3, §4.7). One link per address per minute.
 */
export async function requestApplicationLink(input: string): Promise<void> {
  const email = normaliseEmail(input);
  const app = adminApp();
  const db = getFirestore(app);
  const throttleRef = db.doc(`applicationSignIn/${sha256(email)}`);
  if (!mayResend(adminDate((await throttleRef.get()).get("lastSentAt")), new Date())) return;
  const generated = await getAuth(app).generateSignInWithEmailLink(email, { url: `${siteUrl()}/apply`, handleCodeInApp: true });
  const url = portalSignInUrl(generated, siteUrl(), process.env.FIREBASE_API_KEY || "demo-api-key", "/apply");
  await db.runTransaction(async tx => {
    const throttle = await tx.get(throttleRef);
    if (!mayResend(adminDate(throttle.get("lastSentAt")), new Date())) return;
    tx.set(throttleRef, { lastSentAt: FieldValue.serverTimestamp(), count: FieldValue.increment(1) }, { merge: true });
    queueMail(tx, db, {
      to: email, category: "application.signIn",
      subject: "Your IIA Uganda membership application link",
      text: [
        "Use this link to start or continue your IIA Uganda membership application:", "", url, "",
        "The link works once and expires after a short time. Your answers are saved as you go, so you can ask for a new link at any time.",
        "If you did not ask for it, you can ignore this email.", "", "IIA Uganda",
      ].join("\n"),
    });
  });
}

/** The signed-in applicant. Email-link sign-in proves they control the address. */
async function applicantContext(token: string) {
  const { app, identity } = await verifiedIdentity(token);
  if (!identity.email || identity.email_verified !== true) throw new WorkflowError("Open the link we emailed you to continue your application.");
  const db = getFirestore(app);
  return { app, db, uid: identity.uid, email: identity.email.toLowerCase(), ref: db.doc(`applications/${identity.uid}`) };
}

interface StoredDocument { path: string; name: string; size: number; contentType: string; uploadedAt: Date | null }

function readDocuments(value: unknown): Partial<Record<DocumentKind, StoredDocument>> {
  const stored = (value && typeof value === "object" ? value : {}) as Record<string, Record<string, unknown>>;
  return Object.fromEntries(Object.entries(stored).filter(([kind, doc]) => isDocumentKind(kind) && doc).map(([kind, doc]) => [kind, {
    path: String(doc.path), name: String(doc.name), size: Number(doc.size), contentType: String(doc.contentType),
    uploadedAt: adminDate(doc.uploadedAt),
  }]));
}

export interface ApplicationView {
  email: string;
  state: ApplicationState;
  fields: ApplicationFields;
  documents: Partial<Record<DocumentKind, { name: string; size: number; uploadedAt: string | null }>>;
  feeUgx: number | null;
  submittedAt: string | null;
  invoice: { number: string; path: string; amountUgx: number; status: string } | null;
  /** What the Membership officer asked the applicant to correct, while returned. */
  returnNote: string | null;
  /** Why the application was not approved. */
  rejectionReason: string | null;
  memberNumber: string | null;
}

/** The applicant's own application, or a fresh draft if they have not started. */
export async function myApplication(token: string): Promise<ApplicationView> {
  const { db, email, ref } = await applicantContext(token);
  const doc = await ref.get();
  const documents = readDocuments(doc.get("documents"));
  const invoiceNumber = doc.get("invoiceNumber") as string | undefined;
  const invoice = invoiceNumber ? await db.doc(`invoices/${invoiceNumber}`).get() : null;
  return {
    email,
    state: (doc.get("state") as ApplicationState | undefined) ?? "draft",
    fields: doc.exists ? { ...emptyFields(), ...(doc.get("fields") as ApplicationFields) } : emptyFields(),
    documents: Object.fromEntries(Object.entries(documents).map(([kind, d]) =>
      [kind, { name: d.name, size: d.size, uploadedAt: d.uploadedAt?.toISOString() ?? null }])),
    feeUgx: applicationFee(),
    submittedAt: adminDate(doc.get("submittedAt"))?.toISOString() ?? null,
    invoice: invoice?.exists ? {
      number: invoice.id, path: String(doc.get("invoicePath")), amountUgx: Number(invoice.get("totalUgx")), status: String(invoice.get("status")),
    } : null,
    returnNote: doc.get("state") === "returned" ? doc.get("returnNote") ?? null : null,
    rejectionReason: doc.get("state") === "rejected" ? doc.get("decisionReason") ?? null : null,
    memberNumber: doc.get("memberNumber") ?? null,
  };
}

function requireEditable(state: unknown) {
  if (!applicantCanEdit(state)) throw new WorkflowError("This application has been submitted and can no longer be changed.");
}

/** Keeps a returned application returned while the applicant corrects it. */
const editableState = (state: unknown): ApplicationState => state === "returned" ? "returned" : "draft";

/** Saves the form as it stands. Nothing is required yet, so applicants can stop and come back. */
export async function saveApplication(token: string, input: unknown) {
  const { db, uid, email, ref } = await applicantContext(token);
  const fields = readDraft(input);
  await db.runTransaction(async tx => {
    const doc = await tx.get(ref);
    requireEditable(doc.get("state"));
    tx.set(ref, {
      uid, email, state: editableState(doc.get("state")), fields, updatedAt: FieldValue.serverTimestamp(),
      ...(doc.exists ? {} : { createdAt: FieldValue.serverTimestamp() }),
    }, { merge: true });
  });
  return { savedAt: new Date().toISOString() };
}

/**
 * Stores one document. The file's real type is read from its content, and the
 * object path is random so a replaced file is never served from a cache.
 * Storage is written first; if the application changed meanwhile, the new
 * file is removed again.
 */
export async function uploadDocument(token: string, kind: unknown, file: unknown) {
  const { app, db, uid, email, ref } = await applicantContext(token);
  if (!isDocumentKind(kind)) throw new WorkflowError("Choose which document this is.");
  if (!(file instanceof Blob)) throw new WorkflowError("Choose a file to upload.");
  if (file.size > documentKinds[kind].maxBytes) throw new WorkflowError(`${documentKinds[kind].label}: the file is too large (${documentKinds[kind].accept}).`);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const contentType = checkDocument(kind, bytes);
  requireEditable((await ref.get()).get("state"));

  const bucket = getStorage(app).bucket();
  const path = `applications/${uid}/${kind}-${randomBytes(8).toString("hex")}`;
  const name = cleanFileName((file as File).name);
  await bucket.file(path).save(Buffer.from(bytes), { contentType, resumable: false, metadata: { contentDisposition: "attachment" } });
  let previous: string | null = null;
  try {
    await db.runTransaction(async tx => {
      const doc = await tx.get(ref);
      requireEditable(doc.get("state"));
      previous = readDocuments(doc.get("documents"))[kind]?.path ?? null;
      tx.set(ref, {
        uid, email, state: editableState(doc.get("state")), updatedAt: FieldValue.serverTimestamp(),
        documents: { [kind]: { path, name, size: bytes.length, contentType, uploadedAt: FieldValue.serverTimestamp() } },
        ...(doc.exists ? {} : { createdAt: FieldValue.serverTimestamp(), fields: emptyFields() }),
      }, { merge: true });
    });
  } catch (error) {
    await bucket.file(path).delete({ ignoreNotFound: true });
    throw error;
  }
  if (previous) await bucket.file(previous).delete({ ignoreNotFound: true });
  return { kind, name, size: bytes.length };
}

export async function removeDocument(token: string, kind: unknown) {
  const { app, db, ref } = await applicantContext(token);
  if (!isDocumentKind(kind)) throw new WorkflowError("Choose which document to remove.");
  let path: string | null = null;
  await db.runTransaction(async tx => {
    const doc = await tx.get(ref);
    requireEditable(doc.get("state"));
    path = readDocuments(doc.get("documents"))[kind]?.path ?? null;
    if (path) tx.update(ref, { [`documents.${kind}`]: FieldValue.delete(), updatedAt: FieldValue.serverTimestamp() });
  });
  if (path) await getStorage(app).bucket().file(path).delete({ ignoreNotFound: true });
}

/** Emails of staff who currently hold `role`. Call before any writes in a transaction. */
export async function activeStaffEmails(tx: Transaction, db: Firestore, role: StaffRole): Promise<string[]> {
  const staff = await tx.get(db.collection("staffAccess").limit(200));
  const now = new Date();
  return staff.docs.map(doc => readStaffRecord(doc))
    .filter(record => record?.email && activeRoles(record, now).includes(role))
    .map(record => record!.email!);
}

/** One entry in an application's history, shown to staff. */
export function historyEntry(action: string, by: { uid: string; email?: string | null }, note = "") {
  return { action, at: Timestamp.now(), by: { uid: by.uid, email: by.email ?? null }, ...(note ? { note } : {}) };
}

/**
 * Submits the application: every required answer and document must be there.
 * In one transaction the joining-fee invoice is issued (§3: invoice on
 * application), the applicant is emailed it, and IIA Uganda is told (§3).
 * A returned application is resubmitted the same way, keeping its invoice.
 */
export async function submitApplication(token: string) {
  const { db, uid, email, ref } = await applicantContext(token);
  const fee = applicationFee();
  const now = new Date();
  const invoiceToken = randomBytes(24).toString("base64url");
  const invoicePath = `/invoices/${invoiceToken}`;

  const result = await db.runTransaction(async tx => {
    const doc = await tx.get(ref);
    if (!doc.exists) throw new WorkflowError("Fill in the application before submitting it.");
    requireEditable(doc.get("state"));
    const fields = { ...emptyFields(), ...(doc.get("fields") as ApplicationFields) };
    const problems = submissionProblems(fields, kampalaToday(now));
    const missing = missingDocuments(readDocuments(doc.get("documents")));
    if (problems.length || missing.length) {
      throw new WorkflowError([...problems, ...missing.map(kind => `Upload your ${documentKinds[kind].label.toLowerCase()}.`)].join(" "));
    }
    // §3: former members are reinstated by IIA Uganda rather than applying again.
    if ((await tx.get(db.doc(`memberEmails/${sha256(email)}`))).exists) {
      throw new WorkflowError("This email address belongs to an IIA Uganda member record. Former members are reinstated rather than reapplying: please contact the Membership office.");
    }
    const officers = await activeStaffEmails(tx, db, "membershipOfficer");
    const staffInboxes = new Set([...officers, ...(notificationsAddress() ? [notificationsAddress()!] : [])]);
    const category = applicationCategories[fields.category as keyof typeof applicationCategories];
    const queued = {
      state: "submitted" satisfies ApplicationState, queuedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
      search: { name: fields.fullName.toLowerCase() },
    };

    if (doc.get("state") === "returned") {
      tx.update(ref, {
        ...queued, resubmittedAt: FieldValue.serverTimestamp(), returnNote: FieldValue.delete(),
        history: FieldValue.arrayUnion(historyEntry("resubmitted", { uid, email })),
      });
      recordActivity(tx, db, { uid, email }, {
        area: "applications", action: "application.resubmit", target: uid, summary: `${fields.fullName} resubmitted their corrected application`,
      });
      queueMail(tx, db, {
        to: email, category: "application.resubmitted", subject: "Corrected application received",
        text: [`Dear ${fields.fullName},`, "", "Thank you for correcting your IIA Uganda membership application. The Membership office will review it again.", "", "IIA Uganda"].join("\n"),
      });
      for (const to of staffInboxes) {
        queueMail(tx, db, {
          to, category: "application.staffAlert", subject: `Corrected membership application: ${fields.fullName}`,
          text: `${fields.fullName} (${email}) has corrected and resubmitted their ${category} membership application.\n\nReview it in the staff workspace.`,
        });
      }
      return { invoiceNumber: String(doc.get("invoiceNumber")), invoicePath: String(doc.get("invoicePath")), amountUgx: Number(doc.get("payment.amountUgx")) };
    }

    if (fee === null) throw new WorkflowError("Online applications are not open yet. Please contact IIA Uganda.");
    const year = kampalaYear(now);
    const counterRef = db.doc(`counters/invoices-${year}`);
    const counter = await tx.get(counterRef);

    // All reads are done; writes follow.
    const sequence = Number(counter.get("next") ?? 1);
    const invoiceNumber = formatInvoiceNumber(year, sequence);
    const line: InvoiceLine = {
      description: `Membership application (${category}): joining fee for ${fields.fullName}`, quantity: 1, unitPriceUgx: fee, amountUgx: fee,
    };
    tx.set(counterRef, { next: sequence + 1, updatedAt: FieldValue.serverTimestamp() });
    tx.create(db.doc(`invoices/${invoiceNumber}`), {
      number: invoiceNumber, issuedAt: FieldValue.serverTimestamp(), status: "unpaid" satisfies InvoiceStatus, currency: "UGX",
      billTo: { name: fields.fullName, organisation: null, email }, lines: [line], totalUgx: fee,
      source: { type: "membershipApplication", applicationId: uid },
    });
    tx.create(db.doc(`invoiceAccess/${sha256(invoiceToken)}`), { invoiceNumber });
    tx.update(ref, {
      ...queued, submittedAt: FieldValue.serverTimestamp(),
      invoiceNumber, invoicePath, payment: { status: "unpaid", amountUgx: fee },
      history: FieldValue.arrayUnion(historyEntry("submitted", { uid, email })),
    });
    recordActivity(tx, db, { uid, email }, {
      area: "applications", action: "application.submit", target: uid,
      summary: `${fields.fullName} applied for ${category} membership (invoice ${invoiceNumber})`,
    });
    queueMail(tx, db, {
      to: email, category: "application.submitted",
      subject: `Application received: invoice ${invoiceNumber}`,
      text: [
        `Dear ${fields.fullName},`, "",
        "Thank you for applying for IIA Uganda membership. We have received your application and documents.", "",
        `Your joining fee invoice ${invoiceNumber} for ${formatUgx(fee)} is at ${siteUrl()}${invoicePath}`,
        "Please quote the invoice number when you pay.", "",
        "The Membership office aims to review applications within 7 days. If anything is missing we will email you, and you can correct it with a new link from the application page.",
        "", "IIA Uganda",
      ].join("\n"),
    });
    const notice = [
      `${fields.fullName} (${email}) has applied for ${category} membership.`,
      `Employer: ${fields.employer}, ${fields.jobTitle}. Experience: ${fields.experienceYears} years.`,
      `Joining fee invoice ${invoiceNumber}: ${formatUgx(fee)}.`, "", "Review it in the staff workspace.",
    ].join("\n");
    for (const to of staffInboxes) {
      queueMail(tx, db, { to, category: "application.staffAlert", subject: `New membership application: ${fields.fullName}`, text: notice });
    }
    return { invoiceNumber, invoicePath, amountUgx: fee };
  });
  return result;
}
