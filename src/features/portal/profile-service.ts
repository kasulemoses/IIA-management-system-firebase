import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { FieldValue, Timestamp, getFirestore, type DocumentSnapshot, type Firestore, type Transaction } from "firebase-admin/firestore";
import { adminApp } from "../../lib/firebase/admin.ts";
import { queueMail } from "../../lib/mail/outbox.ts";
import { siteUrl } from "../../lib/site-url.ts";
import { recordActivity } from "../../lib/staff/activity.ts";
import { staffContext, verifiedIdentity } from "../../lib/staff/context.ts";
import { WorkflowError } from "../../lib/staff/error.ts";
import { permissionsOf, type Actor } from "../access/model.ts";
import { readStaffRecord } from "../access/store.ts";
import { memberSearchKeys } from "../members/model.ts";
import {
  checkProfile, emailConfirmHours, openStates, planProfileChange, profileLabels,
  type ProfileFields, type RequestState, type ReviewedField,
} from "./profile-model.ts";

/**
 * Member profile updates (Phase 2 slice 3).
 *
 * - Phone and organisation change at once.
 * - Name and email changes wait in `profileRequests/{memberId}` for the
 *   Membership officer. A new email is confirmed from its inbox first.
 * - Every applied change is kept in `members/{id}/history`.
 */
const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const iso = (value: unknown) => value instanceof Timestamp ? value.toDate().toISOString() : null;
const tokenFormat = /^[A-Za-z0-9_-]{32}$/;
const reasonLimit = 500;

type Changes = Partial<Record<keyof ProfileFields, { from: string; to: string }>>;

/** The signed-in member, who must have signed in with a verified email. */
async function memberActor(token: string): Promise<Actor & { email: string }> {
  const { identity } = await verifiedIdentity(token);
  if (!identity.email || identity.email_verified !== true) throw new WorkflowError("Sign in with the link sent to your email address.");
  return { uid: identity.uid, email: identity.email.toLowerCase() };
}

/** Reads the member linked to an email inside a transaction; the record's email must still match. */
async function memberFor(tx: Transaction, db: Firestore, email: string) {
  const link = await tx.get(db.doc(`memberEmails/${sha256(email)}`));
  if (!link.exists) return null;
  const member = await tx.get(db.doc(`members/${link.get("memberId")}`));
  return member.exists && member.get("email") === email ? member : null;
}

function currentProfile(member: DocumentSnapshot): ProfileFields {
  const text = (key: string) => String(member.get(key) ?? "");
  return { name: text("name"), email: text("email"), phone: text("phone"), organisation: text("organisation") };
}

function difference(current: ProfileFields, next: Partial<ProfileFields>): Changes {
  const changes: Changes = {};
  for (const [key, to] of Object.entries(next) as [keyof ProfileFields, string][]) changes[key] = { from: current[key], to };
  return changes;
}

function writeHistory(tx: Transaction, db: Firestore, memberId: string, entry: { kind: "contact" | "reviewed"; by: Actor; changes: Changes }) {
  tx.create(db.collection(`members/${memberId}/history`).doc(), { ...entry, at: FieldValue.serverTimestamp() });
}

const describeChanges = (changes: Changes) =>
  Object.entries(changes).map(([key, c]) => `${profileLabels[key as keyof ProfileFields]}: ${c!.from || "—"} → ${c!.to || "—"}`).join("; ");

export interface ProfileUpdateResult {
  /** Contact fields changed straight away. */
  applied: (keyof ProfileFields)[];
  /** Name or email changes sent for review. */
  review: ReviewedField[];
  /** Where a confirmation link was sent, when the email is changing. */
  confirmationSentTo: string | null;
}

/** A member saves their details from the portal. */
export async function updateMyProfile(token: string, input: Partial<ProfileFields>): Promise<ProfileUpdateResult> {
  const actor = await memberActor(token);
  const submitted = checkProfile(input);
  const db = getFirestore(adminApp());
  const confirmToken = randomBytes(24).toString("base64url");

  return db.runTransaction(async tx => {
    const member = await memberFor(tx, db, actor.email);
    if (!member) throw new WorkflowError("No member record matches your email address.");
    const requestRef = db.doc(`profileRequests/${member.id}`);
    const request = await tx.get(requestRef);
    const current = currentProfile(member);
    const { contact, reviewed } = planProfileChange(current, submitted);
    const review = Object.keys(reviewed) as ReviewedField[];
    if (!Object.keys(contact).length && !review.length) throw new WorkflowError("Nothing has changed.");
    if (review.length && request.exists && openStates.includes(request.get("state"))) {
      throw new WorkflowError("You already have a name or email change waiting. Withdraw it before asking for another.");
    }
    if (reviewed.email) {
      const taken = await tx.get(db.doc(`memberEmails/${sha256(reviewed.email)}`));
      if (taken.exists && taken.get("memberId") !== member.id) {
        throw new WorkflowError("That email address is already on another member's record. Contact IIA Uganda to sort it out.");
      }
    }

    if (Object.keys(contact).length) {
      tx.update(member.ref, { ...contact, updatedAt: FieldValue.serverTimestamp() });
      writeHistory(tx, db, member.id, { kind: "contact", by: actor, changes: difference(current, contact) });
    }
    if (review.length) {
      const confirming = Boolean(reviewed.email);
      tx.set(requestRef, {
        memberId: member.id, memberName: current.name, globalId: member.get("globalId") ?? null,
        current: { name: current.name, email: current.email }, changes: reviewed,
        state: (confirming ? "awaitingEmail" : "pendingReview") satisfies RequestState,
        requestedBy: actor, requestedAt: FieldValue.serverTimestamp(),
        ...(confirming ? {
          emailTokenHash: sha256(confirmToken),
          emailExpiresAt: Timestamp.fromMillis(Date.now() + emailConfirmHours * 3_600_000),
        } : {}),
      });
      if (reviewed.email) {
        queueMail(tx, db, {
          to: reviewed.email, category: "portal.emailConfirm",
          subject: "Confirm your new email address for IIA Uganda",
          text: [
            `${current.name || "Hello"},`, "",
            "You asked IIA Uganda to use this email address for your membership. Confirm it with this link:", "",
            `${siteUrl()}/portal?confirmEmail=${confirmToken}`, "",
            `The link works for ${emailConfirmHours} hours. After you confirm, the Membership officer reviews the change.`,
            "If you did not ask for this, ignore this email and nothing will change.", "", "IIA Uganda",
          ].join("\n"),
        });
      }
    }
    return { applied: Object.keys(contact) as (keyof ProfileFields)[], review, confirmationSentTo: reviewed.email ?? null };
  });
}

/**
 * Confirms a new email from the link sent to it. Having the link proves
 * access to the inbox, so no sign-in is needed.
 */
export async function confirmEmailChange(token: string): Promise<{ email: string }> {
  if (typeof token !== "string" || !tokenFormat.test(token)) throw new WorkflowError("This confirmation link is not valid.");
  const db = getFirestore(adminApp());
  const found = await db.collection("profileRequests").where("emailTokenHash", "==", sha256(token)).limit(1).get();
  const stale = "This confirmation link has expired or has already been used. Sign in and ask for the change again.";
  if (found.empty) throw new WorkflowError(stale);
  return db.runTransaction(async tx => {
    const request = await tx.get(found.docs[0].ref);
    const expires = request.get("emailExpiresAt");
    if (request.get("state") !== "awaitingEmail" || request.get("emailTokenHash") !== sha256(token) ||
        !(expires instanceof Timestamp) || expires.toMillis() < Date.now()) {
      throw new WorkflowError(stale);
    }
    tx.update(request.ref, {
      state: "pendingReview" satisfies RequestState, emailConfirmedAt: FieldValue.serverTimestamp(),
      emailTokenHash: FieldValue.delete(), emailExpiresAt: FieldValue.delete(),
    });
    return { email: String(request.get("changes.email")) };
  });
}

/** The member withdraws a name or email change that has not been decided. */
export async function withdrawMyRequest(token: string): Promise<void> {
  const actor = await memberActor(token);
  const db = getFirestore(adminApp());
  await db.runTransaction(async tx => {
    const member = await memberFor(tx, db, actor.email);
    if (!member) throw new WorkflowError("No member record matches your email address.");
    const request = await tx.get(db.doc(`profileRequests/${member.id}`));
    if (!request.exists || !openStates.includes(request.get("state"))) throw new WorkflowError("There is no change waiting to withdraw.");
    tx.update(request.ref, {
      state: "cancelled" satisfies RequestState, decidedAt: FieldValue.serverTimestamp(), decidedBy: actor,
      emailTokenHash: FieldValue.delete(), emailExpiresAt: FieldValue.delete(),
    });
  });
}

export interface ProfileRequestView {
  memberId: string;
  memberName: string;
  globalId: string | null;
  state: RequestState;
  current: { name: string; email: string };
  changes: Partial<Record<ReviewedField, string>>;
  requestedAt: string | null;
  decidedBy: string | null;
  decidedAt: string | null;
  reason: string | null;
}

export function requestView(doc: DocumentSnapshot): ProfileRequestView {
  const decidedBy = doc.get("decidedBy") as Actor | undefined;
  return {
    memberId: doc.id, memberName: String(doc.get("memberName") ?? ""), globalId: doc.get("globalId") ?? null,
    state: doc.get("state"), current: doc.get("current"), changes: doc.get("changes") ?? {},
    requestedAt: iso(doc.get("requestedAt")), decidedBy: decidedBy ? decidedBy.email ?? decidedBy.uid : null,
    decidedAt: iso(doc.get("decidedAt")), reason: doc.get("reason") ?? null,
  };
}

/** Name and email changes for staff: awaiting review, awaiting the member's confirmation, and recently settled. */
export async function listProfileRequests(token: string) {
  const ctx = await staffContext(token);
  const held = permissionsOf(readStaffRecord(await ctx.access.get()), new Date());
  if (!held.has("members.manage") && !held.has("members.approve")) throw new WorkflowError("Your account cannot review member records.");
  const requests = ctx.db.collection("profileRequests");
  const [pending, awaiting, recent] = await Promise.all([
    requests.where("state", "==", "pendingReview").limit(200).get(),
    requests.where("state", "==", "awaitingEmail").limit(200).get(),
    // Only settled requests have decidedAt, so this needs no composite index.
    requests.orderBy("decidedAt", "desc").limit(10).get(),
  ]);
  const oldestFirst = (a: ProfileRequestView, b: ProfileRequestView) => (a.requestedAt ?? "").localeCompare(b.requestedAt ?? "");
  return {
    canDecide: held.has("members.manage"),
    pending: pending.docs.map(requestView).sort(oldestFirst),
    awaitingEmail: awaiting.size,
    recent: recent.docs.map(requestView),
  };
}

function requireMemberId(id: unknown): string {
  if (typeof id !== "string" || !/^[a-f0-9]{64}$/.test(id)) throw new WorkflowError("Choose a request.");
  return id;
}

/** Reads what a decision needs and checks the reviewer may make it. */
async function decision(tx: Transaction, ctx: Awaited<ReturnType<typeof staffContext>>, memberId: string) {
  if (!permissionsOf(readStaffRecord(await tx.get(ctx.access)), new Date()).has("members.manage")) {
    throw new WorkflowError("Membership officer access is required.");
  }
  const request = await tx.get(ctx.db.doc(`profileRequests/${memberId}`));
  if (!request.exists || request.get("state") !== "pendingReview") throw new WorkflowError("This request is no longer waiting for review.");
  if (request.get("requestedBy.uid") === ctx.actor.uid || request.get("requestedBy.email") === ctx.actor.email) {
    throw new WorkflowError("Someone else must review a change to your own record.");
  }
  const member = await tx.get(ctx.db.doc(`members/${memberId}`));
  if (!member.exists) throw new WorkflowError("This member is no longer in the register.");
  return { request, member };
}

/** The Membership officer approves a name or email change; the register and the sign-in link are updated. */
export async function approveProfileRequest(token: string, id: string): Promise<void> {
  const memberId = requireMemberId(id);
  const ctx = await staffContext(token);
  await ctx.db.runTransaction(async tx => {
    const { request, member } = await decision(tx, ctx, memberId);
    const current = currentProfile(member);
    const changes = request.get("changes") as Partial<Record<ReviewedField, string>>;
    if (current.name !== request.get("current.name") || current.email !== request.get("current.email")) {
      throw new WorkflowError("The member's record changed after this was requested. Reject it and ask them to request again.");
    }
    const oldLink = current.email ? ctx.db.doc(`memberEmails/${sha256(current.email)}`) : null;
    const newLink = changes.email ? ctx.db.doc(`memberEmails/${sha256(changes.email)}`) : null;
    const [oldSnap, newSnap] = await Promise.all([oldLink ? tx.get(oldLink) : null, newLink ? tx.get(newLink) : null]);
    if (newSnap?.exists && newSnap.get("memberId") !== memberId) {
      throw new WorkflowError("The new email is now on another member's record. Reject this request with a reason.");
    }

    const next = { ...current, ...changes };
    tx.update(member.ref, {
      name: next.name, email: next.email,
      search: memberSearchKeys({ name: next.name, email: next.email, globalId: member.get("globalId") ?? null }),
      updatedAt: FieldValue.serverTimestamp(),
    });
    if (newLink) {
      if (oldSnap?.exists && oldSnap.get("memberId") === memberId) tx.delete(oldLink!);
      tx.set(newLink, { memberId });
    }
    const applied = difference(current, changes);
    writeHistory(tx, ctx.db, memberId, { kind: "reviewed", by: ctx.actor, changes: applied });
    tx.update(request.ref, { state: "approved" satisfies RequestState, decidedBy: ctx.actor, decidedAt: FieldValue.serverTimestamp() });
    recordActivity(tx, ctx.db, ctx.actor, {
      area: "members", action: "members.profile.approve", target: memberId,
      summary: `Approved ${next.name}'s change to their record (${describeChanges(applied)})`,
    });

    const lines = [
      `${next.name},`, "", "IIA Uganda has updated your membership record:", "", describeChanges(applied), "",
      ...(changes.email ? [`Sign in to the member portal with ${changes.email} from now on.`, ""] : []), "IIA Uganda",
    ];
    queueMail(tx, ctx.db, { to: next.email, category: "portal.profileDecision", subject: "Your IIA Uganda record has been updated", text: lines.join("\n") });
    if (changes.email && current.email) {
      queueMail(tx, ctx.db, {
        to: current.email, category: "portal.profileDecision", subject: "Your IIA Uganda email address has changed",
        text: [`${next.name},`, "", `IIA Uganda now holds ${changes.email} as your email address, at your request.`,
          "If you did not ask for this, contact IIA Uganda straight away.", "", "IIA Uganda"].join("\n"),
      });
    }
  });
}

/** The Membership officer turns a change down, with a reason the member sees. */
export async function rejectProfileRequest(token: string, id: string, reason: string): Promise<void> {
  const memberId = requireMemberId(id);
  const why = typeof reason === "string" ? reason.trim() : "";
  if (!why || why.length > reasonLimit) throw new WorkflowError(`Give a reason (up to ${reasonLimit} characters).`);
  const ctx = await staffContext(token);
  await ctx.db.runTransaction(async tx => {
    const { request, member } = await decision(tx, ctx, memberId);
    const current = currentProfile(member);
    tx.update(request.ref, { state: "rejected" satisfies RequestState, reason: why, decidedBy: ctx.actor, decidedAt: FieldValue.serverTimestamp() });
    recordActivity(tx, ctx.db, ctx.actor, {
      area: "members", action: "members.profile.reject", target: memberId,
      summary: `Did not approve ${current.name}'s change to their record: ${why}`,
    });
    if (current.email) {
      queueMail(tx, ctx.db, {
        to: current.email, category: "portal.profileDecision", subject: "Your requested change to your IIA Uganda record",
        text: [`${current.name},`, "", "IIA Uganda could not make the change you asked for:", "", why, "",
          "You can sign in to the member portal to ask again, or contact IIA Uganda.", "", "IIA Uganda"].join("\n"),
      });
    }
  });
}
