import "server-only";
import { FieldValue, Timestamp, type DocumentSnapshot, type Query, type Transaction } from "firebase-admin/firestore";
import { getStorage } from "firebase-admin/storage";
import { kampalaToday } from "../../lib/format/dates.ts";
import { queueMail } from "../../lib/mail/outbox.ts";
import { siteUrl } from "../../lib/site-url.ts";
import { recordActivity } from "../../lib/staff/activity.ts";
import { staffContext, type StaffContext } from "../../lib/staff/context.ts";
import { WorkflowError } from "../../lib/staff/error.ts";
import { permissionsOf, type Actor, type Permission } from "../access/model.ts";
import { readStaffRecord } from "../access/store.ts";
import type { MemberRecord } from "../members/model.ts";
import { linkConflicts, readPlacements, writeMember } from "../members/register.ts";
import { kampalaYear } from "../registrations/model.ts";
import { toCsv } from "../reports/model.ts";
import {
  applicationCategories, daysWaiting, documentKinds, emptyFields, formatLocalId, globalExportColumns, isDocumentKind,
  readChecks, readNote, turnaroundDays, uncheckedItems,
  type ApplicationFields, type ApplicationState, type DocumentKind,
} from "./model.ts";
import { activeStaffEmails, historyEntry } from "./service.ts";

/** Firebase Auth user IDs, which are also application document IDs. */
const idFormat = /^[A-Za-z0-9]{1,128}$/;
const iso = (value: unknown) => value instanceof Timestamp ? value.toDate().toISOString() : null;
const dateOf = (value: unknown) => value instanceof Timestamp ? value.toDate() : null;
const who = (actor: unknown) => {
  const a = actor as Actor | undefined;
  return a ? a.email ?? a.uid : null;
};

/** The queues staff work from. Decided applications are shown for 90 days. */
export const reviewQueues = {
  review: { label: "To review", states: ["submitted"] },
  returned: { label: "Returned to applicant", states: ["returned"] },
  approval: { label: "Awaiting approval", states: ["recommended"] },
  decided: { label: "Decided", states: ["approved", "rejected"] },
} as const satisfies Record<string, { label: string; states: readonly ApplicationState[] }>;
export type ReviewQueue = keyof typeof reviewQueues;
const decidedDays = 90;
const queueLimit = 200;

const viewPermissions: Permission[] = ["members.manage", "members.approve"];

async function held(ctx: StaffContext, tx?: Transaction) {
  const access = tx ? await tx.get(ctx.access) : await ctx.access.get();
  return permissionsOf(readStaffRecord(access), new Date());
}

async function viewer(token: string) {
  const ctx = await staffContext(token);
  const granted = await held(ctx);
  if (!viewPermissions.some(p => granted.has(p))) throw new WorkflowError("Your account cannot review membership applications.");
  return { ctx, granted };
}

function applicationRef(ctx: StaffContext, id: unknown) {
  if (typeof id !== "string" || !idFormat.test(id)) throw new WorkflowError("Choose an application.");
  return ctx.db.doc(`applications/${id}`);
}

function fieldsOf(doc: DocumentSnapshot): ApplicationFields {
  return { ...emptyFields(), ...(doc.get("fields") as ApplicationFields | undefined) };
}

const categoryLabel = (fields: ApplicationFields) =>
  applicationCategories[fields.category as keyof typeof applicationCategories] ?? fields.category;

function summary(doc: DocumentSnapshot, now: Date) {
  const fields = fieldsOf(doc);
  const state = doc.get("state") as ApplicationState;
  const submittedAt = dateOf(doc.get("submittedAt"));
  // The 7 days run from the latest complete submission: time the applicant spends correcting does not count.
  const waitingSince = dateOf(doc.get("resubmittedAt")) ?? submittedAt;
  const waiting = waitingSince ? daysWaiting(waitingSince, now) : 0;
  return {
    id: doc.id, state, name: fields.fullName, email: String(doc.get("email") ?? ""), category: categoryLabel(fields),
    employer: fields.employer, jobTitle: fields.jobTitle,
    submittedAt: submittedAt?.toISOString() ?? null, waitingSince: waitingSince?.toISOString() ?? null, queuedAt: iso(doc.get("queuedAt")),
    daysWaiting: waiting, overdue: (state === "submitted" || state === "recommended") && waiting > turnaroundDays,
    paid: doc.get("payment.status") === "paid", invoiceNumber: (doc.get("invoiceNumber") as string | undefined) ?? null,
    recommendedBy: who(doc.get("recommendedBy")), decidedBy: who(doc.get("decidedBy")), decidedAt: iso(doc.get("decidedAt")),
    reason: (doc.get("decisionReason") as string | undefined) ?? null, localId: (doc.get("localId") as string | undefined) ?? null,
  };
}
export type ApplicationSummary = ReturnType<typeof summary>;

/** One queue of applications, oldest first, plus how many are in each queue. */
export async function listApplications(token: string, queue: unknown) {
  const { ctx } = await viewer(token);
  const which: ReviewQueue = typeof queue === "string" && Object.hasOwn(reviewQueues, queue) ? queue as ReviewQueue : "review";
  const applications = ctx.db.collection("applications");
  const now = new Date();
  const since = Timestamp.fromDate(new Date(now.getTime() - decidedDays * 86_400_000));
  const decided = applications.where("decidedAt", ">=", since);
  const count = async (q: Query) => (await q.count().get()).data().count;
  const [counts, docs] = await Promise.all([
    Promise.all([
      count(applications.where("state", "==", "submitted")),
      count(applications.where("state", "==", "returned")),
      count(applications.where("state", "==", "recommended")),
      count(decided),
    ]),
    which === "decided"
      ? decided.orderBy("decidedAt", "desc").limit(queueLimit).get()
      : applications.where("state", "==", reviewQueues[which].states[0]).limit(queueLimit).get(),
  ]);
  const items = docs.docs.map(doc => summary(doc, now));
  // Queues are worked oldest first; one-field queries keep Firestore free of composite indexes.
  if (which !== "decided") items.sort((a, b) => (a.queuedAt ?? "").localeCompare(b.queuedAt ?? ""));
  return {
    queue: which, items,
    counts: { review: counts[0], returned: counts[1], approval: counts[2], decided: counts[3] } satisfies Record<ReviewQueue, number>,
  };
}

/** Everything a reviewer needs to decide one application, and what this person may do with it. */
export async function applicationDetail(token: string, id: unknown) {
  const { ctx, granted } = await viewer(token);
  const doc = await applicationRef(ctx, id).get();
  if (!doc.exists || doc.get("state") === "draft") throw new WorkflowError("This application is not available.");
  const invoiceNumber = doc.get("invoiceNumber") as string | undefined;
  const invoice = invoiceNumber ? await ctx.db.doc(`invoices/${invoiceNumber}`).get() : null;
  const state = doc.get("state") as ApplicationState;
  const recommendedByUid = doc.get("recommendedBy.uid") as string | undefined;
  const documents = (doc.get("documents") ?? {}) as Record<string, { name: string; size: number; contentType: string }>;
  const history = (doc.get("history") ?? []) as { action: string; at: unknown; by: Actor; note?: string }[];
  return {
    ...summary(doc, new Date()),
    fields: fieldsOf(doc),
    documents: (Object.keys(documentKinds) as DocumentKind[]).filter(kind => documents[kind]).map(kind => ({
      kind, label: documentKinds[kind].label, name: documents[kind].name, size: documents[kind].size, contentType: documents[kind].contentType,
    })),
    checks: readChecks(doc.get("review.checks")),
    reviewNote: (doc.get("review.note") as string | undefined) ?? "",
    returnNote: (doc.get("returnNote") as string | undefined) ?? null,
    sendBackNote: state === "submitted" ? (doc.get("sendBackNote") as string | undefined) ?? null : null,
    invoice: invoice?.exists ? { number: invoice.id, status: String(invoice.get("status")), amountUgx: Number(invoice.get("totalUgx")) } : null,
    history: history.map(h => ({ action: h.action, at: iso(h.at), by: who(h.by), note: h.note ?? null })).reverse(),
    can: {
      review: granted.has("members.manage") && state === "submitted",
      decide: granted.has("members.approve") && state === "recommended" && recommendedByUid !== ctx.actor.uid,
      reject: granted.has("members.approve") && (state === "submitted" || (state === "recommended" && recommendedByUid !== ctx.actor.uid)),
    },
    recommendedByMe: recommendedByUid === ctx.actor.uid,
  };
}
export type ApplicationDetail = Awaited<ReturnType<typeof applicationDetail>>;

/**
 * One uploaded document, for a reviewer to open. Files are at most 4 MB and
 * are returned as raw bytes (base64 would push the largest past Vercel's
 * 4.5 MB response limit).
 */
export async function applicationDocument(token: string, id: unknown, kind: unknown) {
  const { ctx } = await viewer(token);
  if (!isDocumentKind(kind)) throw new WorkflowError("Choose a document.");
  const doc = await applicationRef(ctx, id).get();
  const stored = doc.get(`documents.${kind}`) as { path: string; name: string; contentType: string } | undefined;
  if (!doc.exists || doc.get("state") === "draft" || !stored) throw new WorkflowError("This document is not available.");
  const [bytes] = await getStorage(ctx.app).bucket().file(stored.path).download();
  return { name: stored.name, contentType: stored.contentType, bytes };
}

/**
 * Runs one review step in a transaction: checks the permission and the
 * application's state, then lets `act` write. Everything `act` reads must
 * come before its writes.
 */
async function step<T>(token: string, id: unknown, permission: Permission, states: ApplicationState[],
  act: (tx: Transaction, ctx: StaffContext, doc: DocumentSnapshot) => Promise<T>): Promise<T> {
  const ctx = await staffContext(token);
  const ref = applicationRef(ctx, id);
  return ctx.db.runTransaction(async tx => {
    const granted = await held(ctx, tx);
    if (!granted.has(permission)) {
      throw new WorkflowError(permission === "members.approve"
        ? "Only Management can decide membership applications."
        : "Only the Membership office can review applications.");
    }
    const doc = await tx.get(ref);
    if (!doc.exists) throw new WorkflowError("This application is not available.");
    if (!states.includes(doc.get("state"))) throw new WorkflowError("This application has moved on since you opened it. Reload to see where it stands.");
    return act(tx, ctx, doc);
  });
}

const applyLink = () => `${siteUrl()}/apply`;

/** Saves the reviewer's checklist and private note without moving the application on. */
export async function saveReview(token: string, id: unknown, checks: unknown, note: unknown) {
  const review = { checks: readChecks(checks), note: readNote(note, "the review note", true) };
  await step(token, id, "members.manage", ["submitted"], async (tx, ctx, doc) => {
    tx.update(doc.ref, { review: { ...review, by: ctx.actor, at: FieldValue.serverTimestamp() }, updatedAt: FieldValue.serverTimestamp() });
  });
}

/** Sends the application back to the applicant to correct, with a message they see and are emailed (§3). */
export async function returnApplication(token: string, id: unknown, message: unknown) {
  const note = readNote(message, "what the applicant needs to correct");
  await step(token, id, "members.manage", ["submitted"], async (tx, ctx, doc) => {
    const fields = fieldsOf(doc);
    tx.update(doc.ref, {
      state: "returned" satisfies ApplicationState, returnNote: note, returnedAt: FieldValue.serverTimestamp(),
      queuedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
      history: FieldValue.arrayUnion(historyEntry("returned", ctx.actor, note)),
    });
    recordActivity(tx, ctx.db, ctx.actor, {
      area: "applications", action: "application.return", target: doc.id, summary: `Returned ${fields.fullName}'s application for correction`,
    });
    queueMail(tx, ctx.db, {
      to: String(doc.get("email")), category: "application.returned", subject: "Your IIA Uganda application needs a correction",
      text: [
        `Dear ${fields.fullName},`, "",
        "The Membership office has reviewed your application and needs the following before it can continue:", "",
        note, "",
        `Please sign in at ${applyLink()} with this email address, make the changes and submit the application again. Your invoice stays the same.`,
        "", "IIA Uganda",
      ].join("\n"),
    });
  });
}

/** The Membership officer confirms every check and passes the application to Management. */
export async function recommendApplication(token: string, id: unknown, checks: unknown, note: unknown) {
  const review = { checks: readChecks(checks), note: readNote(note, "the review note", true) };
  const missing = uncheckedItems(review.checks);
  if (missing.length) throw new WorkflowError("Tick every check before recommending approval, or return the application to the applicant.");
  await step(token, id, "members.manage", ["submitted"], async (tx, ctx, doc) => {
    const managers = await activeStaffEmails(tx, ctx.db, "management");
    const fields = fieldsOf(doc);
    tx.update(doc.ref, {
      state: "recommended" satisfies ApplicationState, recommendedBy: ctx.actor, recommendedAt: FieldValue.serverTimestamp(),
      review: { ...review, by: ctx.actor, at: FieldValue.serverTimestamp() }, sendBackNote: FieldValue.delete(),
      queuedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
      history: FieldValue.arrayUnion(historyEntry("recommended", ctx.actor, review.note)),
    });
    recordActivity(tx, ctx.db, ctx.actor, {
      area: "applications", action: "application.recommend", target: doc.id, summary: `Recommended ${fields.fullName} for membership`,
    });
    for (const to of managers) {
      queueMail(tx, ctx.db, {
        to, category: "application.recommended", subject: `Membership application to approve: ${fields.fullName}`,
        text: `${ctx.actor.email ?? "The Membership office"} has reviewed ${fields.fullName}'s application and recommends approval.\n\nDecide it in the staff workspace under Applications.`,
      });
    }
  });
}

/** Management returns a recommendation to the Membership office with a reason. */
export async function sendBackToReview(token: string, id: unknown, reason: unknown) {
  const note = readNote(reason, "why it is going back for review");
  await step(token, id, "members.approve", ["recommended"], async (tx, ctx, doc) => {
    requireSecondPerson(ctx, doc);
    tx.update(doc.ref, {
      state: "submitted" satisfies ApplicationState, sendBackNote: note, recommendedBy: FieldValue.delete(),
      queuedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
      history: FieldValue.arrayUnion(historyEntry("sentBack", ctx.actor, note)),
    });
    recordActivity(tx, ctx.db, ctx.actor, {
      area: "applications", action: "application.sendBack", target: doc.id, summary: `Sent ${fieldsOf(doc).fullName}'s application back for review`,
    });
  });
}

function requireSecondPerson(ctx: StaffContext, doc: DocumentSnapshot) {
  if (doc.get("recommendedBy.uid") === ctx.actor.uid) {
    throw new WorkflowError("A different person must decide an application you recommended.");
  }
}

/**
 * Management approves a recommended application once the joining fee is
 * paid. The applicant joins the register with an IIA Uganda reference and
 * their sign-in email, so the member portal works for them straight away.
 */
export async function approveApplication(token: string, id: unknown) {
  const year = kampalaYear(new Date());
  return step(token, id, "members.approve", ["recommended"], async (tx, ctx, doc) => {
    requireSecondPerson(ctx, doc);
    if (doc.get("payment.status") !== "paid") {
      throw new WorkflowError("The joining fee has not been paid yet. Approve the application once Finance has confirmed the payment.");
    }
    const fields = fieldsOf(doc);
    const email = String(doc.get("email"));
    const counterRef = ctx.db.doc(`counters/members-${year}`);
    const counter = await tx.get(counterRef);
    const sequence = Number(counter.get("next") ?? 1);
    const localId = formatLocalId(year, sequence);
    const record: MemberRecord = {
      source: "application", sourceId: localId, globalId: null, name: fields.fullName, status: "active", email,
      phone: fields.phone, organisation: fields.employer, category: categoryLabel(fields), paidThrough: null,
    };
    const [placement] = await readPlacements(ctx.db, [record], refs => tx.getAll(...refs));
    if (placement.member.exists || linkConflicts(placement).length) {
      throw new WorkflowError("This applicant's email already belongs to a member record. Check the register before deciding.");
    }

    writeMember(tx, ctx.db, placement, [], { applicationId: doc.id });
    tx.set(counterRef, { next: sequence + 1, updatedAt: FieldValue.serverTimestamp() });
    tx.update(doc.ref, {
      state: "approved" satisfies ApplicationState, memberId: placement.key, localId,
      decidedBy: ctx.actor, decidedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
      history: FieldValue.arrayUnion(historyEntry("approved", ctx.actor)),
    });
    recordActivity(tx, ctx.db, ctx.actor, {
      area: "applications", action: "application.approve", target: doc.id,
      summary: `Approved ${fields.fullName} as member ${localId} (recommended by ${who(doc.get("recommendedBy"))})`,
    });
    queueMail(tx, ctx.db, {
      to: email, category: "application.approved", subject: "Welcome to IIA Uganda",
      text: [
        `Dear ${fields.fullName},`, "",
        `Congratulations: your application has been approved and you are now a member of IIA Uganda. Your IIA Uganda reference is ${localId}.`, "",
        `Sign in to the member portal at ${siteUrl()}/portal with this email address to see your membership, invoices and receipts, and to pay your first annual subscription, which is billed separately from the joining fee.`,
        "We will register you with IIA Global, which issues your IIA membership number, and let you know it.", "",
        "IIA Uganda",
      ].join("\n"),
    });
    return { localId, memberId: placement.key };
  });
}

/**
 * Management declines an application with a reason the applicant is emailed.
 * An unpaid joining-fee invoice is cancelled so it cannot be paid; a fee
 * already paid is left for Finance to refund, and the applicant is told.
 */
export async function rejectApplication(token: string, id: unknown, reason: unknown) {
  const note = readNote(reason, "the reason the applicant will see");
  await step(token, id, "members.approve", ["submitted", "recommended"], async (tx, ctx, doc) => {
    if (doc.get("state") === "recommended") requireSecondPerson(ctx, doc);
    const invoiceNumber = doc.get("invoiceNumber") as string | undefined;
    const invoiceRef = invoiceNumber ? ctx.db.doc(`invoices/${invoiceNumber}`) : null;
    const invoice = invoiceRef ? await tx.get(invoiceRef) : null;
    const feePaid = invoice?.get("status") === "paid";
    const finance = feePaid ? await activeStaffEmails(tx, ctx.db, "financeOfficer") : [];
    const fields = fieldsOf(doc);
    // Reads are done; writes follow.
    for (const to of finance) {
      queueMail(tx, ctx.db, {
        to, category: "application.refund", subject: `Joining fee to refund: ${fields.fullName}`,
        text: `${fields.fullName}'s membership application was not approved, but their joining fee on invoice ${invoiceNumber} was paid. Please arrange the refund.`,
      });
    }
    if (invoice?.exists && invoice.get("status") === "unpaid") {
      tx.update(invoiceRef!, { status: "cancelled", cancelledAt: FieldValue.serverTimestamp(), cancelledBy: ctx.actor, cancelReason: "Membership application not approved" });
    }
    tx.update(doc.ref, {
      state: "rejected" satisfies ApplicationState, decisionReason: note,
      decidedBy: ctx.actor, decidedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
      history: FieldValue.arrayUnion(historyEntry("rejected", ctx.actor, note)),
    });
    recordActivity(tx, ctx.db, ctx.actor, {
      area: "applications", action: "application.reject", target: doc.id,
      summary: `Did not approve ${fields.fullName}'s application: ${note}` +
        (feePaid ? ` (joining fee on invoice ${invoiceNumber} was paid and needs refunding)` : invoice?.exists ? ` (invoice ${invoiceNumber} cancelled)` : ""),
    });
    queueMail(tx, ctx.db, {
      to: String(doc.get("email")), category: "application.rejected", subject: "Your IIA Uganda membership application",
      text: [
        `Dear ${fields.fullName},`, "",
        "Thank you for applying for IIA Uganda membership. After review, we are unable to approve your application at this time, for the following reason:", "",
        note, "",
        feePaid ? "The Finance office will contact you about refunding your joining fee." : "Your joining fee invoice has been cancelled, so no payment is due.",
        "If you have questions, please contact the Membership office.", "", "IIA Uganda",
      ].join("\n"),
    });
  });
}

const maxExport = 2000;

/**
 * The file IIA Global needs to register newly approved members. By default it
 * holds members not yet sent, and marks them sent; `includeSent` repeats the
 * whole list without changing anything.
 */
export async function globalExportCsv(token: string, includeSent: boolean) {
  const { ctx } = await viewer(token);
  const approved = await ctx.db.collection("applications").where("state", "==", "approved").limit(maxExport).get();
  const chosen = approved.docs
    .filter(doc => includeSent || !doc.get("globalExportedAt"))
    .sort((a, b) => String(a.get("localId")).localeCompare(String(b.get("localId"))));
  if (!chosen.length) {
    throw new WorkflowError(includeSent ? "No applications have been approved yet." : "Every approved member has already been sent to IIA Global.");
  }
  const rows = chosen.map(doc => {
    const f = fieldsOf(doc);
    const decided = dateOf(doc.get("decidedAt"));
    return [
      doc.get("localId"), f.title, f.fullName, doc.get("email"), f.phone, f.dateOfBirth, f.gender, f.nationality,
      f.employer, f.jobTitle, categoryLabel(f), `${f.qualification}, ${f.institution} (${f.graduationYear})`,
      f.professionalQualifications, f.globalId, decided ? kampalaToday(decided) : "",
    ];
  });
  const csv = toCsv([[...globalExportColumns], ...rows]);

  // Mark what was sent, in batches within Firestore's per-commit limit.
  const unsent = includeSent ? [] : chosen;
  for (let i = 0; i < unsent.length; i += 400) {
    const batch = ctx.db.batch();
    for (const doc of unsent.slice(i, i + 400)) batch.update(doc.ref, { globalExportedAt: FieldValue.serverTimestamp(), globalExportedBy: ctx.actor });
    await batch.commit();
  }
  await ctx.db.runTransaction(async tx => recordActivity(tx, ctx.db, ctx.actor, {
    area: "applications", action: "report.export", target: "globalRegistration",
    summary: `Downloaded the IIA Global registration file (${rows.length} ${rows.length === 1 ? "member" : "members"}${includeSent ? ", including those sent before" : ""})`,
  }));
  return { filename: `iia-global-registration-${kampalaToday()}.csv`, csv, count: rows.length };
}

