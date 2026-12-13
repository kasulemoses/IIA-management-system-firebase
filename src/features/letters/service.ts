import "server-only";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { FieldValue, Timestamp, getFirestore, type DocumentSnapshot, type Firestore } from "firebase-admin/firestore";
import { adminApp } from "../../lib/firebase/admin.ts";
import { kampalaToday } from "../../lib/format/dates.ts";
import { queueMail } from "../../lib/mail/outbox.ts";
import { siteUrl } from "../../lib/site-url.ts";
import { recordActivity } from "../../lib/staff/activity.ts";
import { staffContext } from "../../lib/staff/context.ts";
import { WorkflowError } from "../../lib/staff/error.ts";
import { permissionsOf, type Actor, type Permission } from "../access/model.ts";
import { readStaffRecord } from "../access/store.ts";
import { issuer } from "../invoices/model.ts";
import type { MemberStatus } from "../members/model.ts";
import { findMember, memberIdentity } from "../portal/service.ts";
import { kampalaYear } from "../registrations/model.ts";
import {
  formatLetterNumber, letterEligibility, letterNumberFormat, letterStatus, normaliseCode, readAddressee, signatory,
  verificationCode, type Eligibility, type LetterStatus,
} from "./model.ts";

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const tokenFormat = /^[A-Za-z0-9_-]{32}$/;
const adminDate = (value: unknown) => value instanceof Timestamp ? value.toDate() : null;
const iso = (value: unknown) => adminDate(value)?.toISOString() ?? null;
/** How many letters a member sees, and staff see per page. */
const listLimit = 25;

export interface LetterSummary {
  number: string; addressee: string; issuedAt: string | null; validUntil: string; status: LetterStatus;
}
export interface MyLetters { eligibility: Eligibility; letters: LetterSummary[] }

const standing = (member: DocumentSnapshot) => ({
  status: member.get("status") as MemberStatus, paidThrough: (member.get("paidThrough") as string | null) || null,
});

function summary(letter: DocumentSnapshot, memberStatus: MemberStatus | null, today: string): LetterSummary {
  return {
    number: letter.id, addressee: String(letter.get("addressee") ?? ""), issuedAt: iso(letter.get("issuedAt")),
    validUntil: letter.get("validUntil"),
    status: letterStatus({ validUntil: letter.get("validUntil"), withdrawn: Boolean(letter.get("withdrawnAt")) }, memberStatus, today),
  };
}

async function signedInMember(token: string) {
  const email = await memberIdentity(token);
  const db = getFirestore(adminApp());
  const member = await findMember(db, email);
  if (!member) throw new WorkflowError("No member record matches your email address.");
  return { db, email, member };
}

const newest = (a: DocumentSnapshot, b: DocumentSnapshot) =>
  (adminDate(b.get("issuedAt"))?.getTime() ?? 0) - (adminDate(a.get("issuedAt"))?.getTime() ?? 0);

/** Whether the signed-in member can get a letter now, and the letters they already have. */
export async function myLetters(token: string): Promise<MyLetters> {
  const { db, member } = await signedInMember(token);
  const today = kampalaToday();
  const letters = await db.collection("letters").where("memberId", "==", member.id).get();
  return {
    eligibility: letterEligibility(standing(member), today),
    letters: letters.docs.sort(newest).slice(0, listLimit).map(l => summary(l, member.get("status"), today)),
  };
}

async function accessLink(db: Firestore, letterNumber: string, via: string) {
  const linkToken = randomBytes(24).toString("base64url");
  return { ref: db.doc(`letterAccess/${sha256(linkToken)}`), data: { letterNumber, issuedVia: via, issuedAt: FieldValue.serverTimestamp() }, path: `/letters/${linkToken}` };
}

/**
 * Issues a letter of good standing to the signed-in member and returns a
 * private link to it. Asking again for the same addressee while the same
 * paid-through date holds reopens the existing letter instead of numbering a new one.
 */
export async function issueLetter(token: string, addresseeInput: string) {
  let addressee: string;
  try { addressee = readAddressee(addresseeInput); } catch (error) { throw new WorkflowError((error as Error).message); }
  const { db, member } = await signedInMember(token);
  const now = new Date();
  const today = kampalaToday(now);
  const year = kampalaYear(now);

  return db.runTransaction(async tx => {
    const current = await tx.get(member.ref);
    const eligibility = letterEligibility(standing(current), today);
    if (!eligibility.eligible) throw new WorkflowError(eligibility.reason);
    const mine = await tx.get(db.collection("letters").where("memberId", "==", member.id));
    const same = mine.docs.find(l => !l.get("withdrawnAt") && l.get("addressee") === addressee && l.get("validUntil") === eligibility.validUntil);
    if (same) {
      const link = await accessLink(db, same.id, "portal");
      tx.create(link.ref, link.data);
      return { letterNumber: same.id, letterPath: link.path, created: false };
    }
    const counterRef = db.doc(`counters/letters-${year}`);
    const counter = await tx.get(counterRef);

    // Reads are done; writes follow.
    const sequence = Number(counter.get("next") ?? 1);
    const letterNumber = formatLetterNumber(year, sequence);
    const link = await accessLink(db, letterNumber, "portal");
    tx.set(counterRef, { next: sequence + 1, updatedAt: FieldValue.serverTimestamp() });
    tx.create(db.doc(`letters/${letterNumber}`), {
      number: letterNumber, memberId: member.id, addressee, validUntil: eligibility.validUntil,
      // The holder's details as certified on the day, so a later edit never changes an issued letter.
      name: String(current.get("name") ?? ""), globalId: current.get("globalId") ?? null, category: String(current.get("category") ?? ""),
      code: verificationCode(randomBytes(16)), issuedAt: FieldValue.serverTimestamp(), withdrawnAt: null,
    });
    tx.create(link.ref, link.data);
    recordActivity(tx, db, { uid: `member:${member.id}`, email: current.get("email") ?? null }, {
      area: "members", action: "letter.issue", target: letterNumber,
      summary: `Letter of good standing ${letterNumber} issued to ${current.get("name") || "a member"}, valid until ${eligibility.validUntil}`,
    });
    return { letterNumber, letterPath: link.path, created: true };
  });
}

/** A fresh private link to one of the signed-in member's own letters. */
export async function openMyLetter(token: string, letterNumber: string) {
  if (typeof letterNumber !== "string" || !letterNumberFormat.test(letterNumber)) throw new WorkflowError("Choose a letter.");
  const { db, member } = await signedInMember(token);
  const letter = await db.doc(`letters/${letterNumber}`).get();
  if (!letter.exists || letter.get("memberId") !== member.id) throw new WorkflowError("Choose a letter.");
  const link = await accessLink(db, letterNumber, "portal");
  await link.ref.create(link.data);
  return link.path;
}

export interface LetterView {
  number: string; name: string; globalId: string | null; category: string; addressee: string;
  issuedAt: string; validUntil: string; code: string; status: LetterStatus;
  verifyUrl: string; signatory: { name: string; title: string }; issuer: ReturnType<typeof issuer>;
}

export async function letterByToken(token: string): Promise<LetterView | null> {
  if (typeof token !== "string" || !tokenFormat.test(token)) return null;
  const db = getFirestore(adminApp());
  const access = await db.doc(`letterAccess/${sha256(token)}`).get();
  if (!access.exists) return null;
  const letter = await db.doc(`letters/${access.get("letterNumber")}`).get();
  if (!letter.exists) return null;
  const member = await db.doc(`members/${letter.get("memberId")}`).get();
  const code = String(letter.get("code"));
  return {
    number: letter.id, name: letter.get("name"), globalId: letter.get("globalId") ?? null, category: letter.get("category"),
    addressee: letter.get("addressee"), issuedAt: iso(letter.get("issuedAt")) ?? new Date().toISOString(),
    validUntil: letter.get("validUntil"), code,
    status: summary(letter, member.exists ? member.get("status") : null, kampalaToday()).status,
    verifyUrl: `${siteUrl()}/verify?letter=${encodeURIComponent(letter.id)}&code=${code}`,
    signatory: signatory(), issuer: issuer(),
  };
}

export interface Verification {
  number: string; name: string; globalId: string | null; issuedOn: string | null; validUntil: string; status: LetterStatus;
}

/**
 * Public check of a letter by its number and verification code. Any mismatch
 * gives the same "not found" answer, so numbers cannot be probed on their own.
 */
export async function verifyLetter(numberInput: string, codeInput: string): Promise<Verification | null> {
  const number = String(numberInput ?? "").trim().toUpperCase();
  const code = normaliseCode(codeInput);
  if (!letterNumberFormat.test(number) || !code) return null;
  const db = getFirestore(adminApp());
  const letter = await db.doc(`letters/${number}`).get();
  if (!letter.exists) return null;
  const stored = Buffer.from(String(letter.get("code")));
  if (stored.length !== code.length || !timingSafeEqual(stored, Buffer.from(code))) return null;
  const member = await db.doc(`members/${letter.get("memberId")}`).get();
  const view = summary(letter, member.exists ? member.get("status") : null, kampalaToday());
  return { number, name: letter.get("name"), globalId: letter.get("globalId") ?? null, issuedOn: view.issuedAt, validUntil: view.validUntil, status: view.status };
}

async function requireStaff(token: string, needed: Permission[], message: string) {
  const ctx = await staffContext(token);
  const granted = permissionsOf(readStaffRecord(await ctx.access.get()), new Date());
  if (!needed.some(p => granted.has(p))) throw new WorkflowError(message);
  return { ...ctx, granted };
}

export interface StaffLetter extends LetterSummary { name: string; globalId: string | null; withdrawnReason: string | null }

/** The most recent letters, newest first, for the Members workspace. */
export async function recentLetters(token: string) {
  const ctx = await requireStaff(token, ["members.manage", "members.approve"], "Your account cannot view letters of good standing.");
  const today = kampalaToday();
  const letters = await ctx.db.collection("letters").orderBy("issuedAt", "desc").limit(listLimit).get();
  const memberRefs = [...new Set(letters.docs.map(l => String(l.get("memberId"))))].map(id => ctx.db.doc(`members/${id}`));
  const members = memberRefs.length ? await ctx.db.getAll(...memberRefs) : [];
  const statusOf = new Map(members.map(m => [m.id, m.exists ? m.get("status") as MemberStatus : null]));
  return {
    canWithdraw: ctx.granted.has("members.manage"),
    letters: letters.docs.map((l): StaffLetter => ({
      ...summary(l, statusOf.get(l.get("memberId")) ?? null, today),
      name: l.get("name"), globalId: l.get("globalId") ?? null, withdrawnReason: l.get("withdrawnReason") ?? null,
    })),
  };
}

/** Withdraws a letter, for example one issued in error. Verification then reports it as withdrawn. */
export async function withdrawLetter(token: string, letterNumber: string, reasonInput: string) {
  const ctx = await requireStaff(token, ["members.manage"], "Only the Membership office can withdraw letters.");
  const reason = String(reasonInput ?? "").replace(/\s+/g, " ").trim();
  if (reason.length < 5 || reason.length > 300) throw new WorkflowError("Give a reason of 5 to 300 characters.");
  if (typeof letterNumber !== "string" || !letterNumberFormat.test(letterNumber)) throw new WorkflowError("Choose a letter.");
  const actor: Actor = ctx.actor;
  await ctx.db.runTransaction(async tx => {
    const ref = ctx.db.doc(`letters/${letterNumber}`);
    const letter = await tx.get(ref);
    if (!letter.exists) throw new WorkflowError("That letter no longer exists.");
    if (letter.get("withdrawnAt")) throw new WorkflowError("That letter has already been withdrawn.");
    const member = await tx.get(ctx.db.doc(`members/${letter.get("memberId")}`));
    tx.update(ref, { withdrawnAt: FieldValue.serverTimestamp(), withdrawnBy: actor, withdrawnReason: reason });
    const email = member.exists ? member.get("email") as string | null : null;
    if (email) {
      queueMail(tx, ctx.db, {
        to: email, category: "letter.withdrawn", subject: `Letter of good standing ${letterNumber} withdrawn`,
        text: [
          `Dear ${letter.get("name") || "member"},`, "",
          `IIA Uganda has withdrawn letter of good standing ${letterNumber}. Anyone who checks it will now be told it is withdrawn.`,
          `Reason: ${reason}`, "",
          `If you need a new letter, sign in to the member portal at ${siteUrl()}/portal, or contact the Membership office.`,
          "", "IIA Uganda",
        ].join("\n"),
      });
    }
    recordActivity(tx, ctx.db, actor, {
      area: "members", action: "letter.withdraw", target: letterNumber,
      summary: `Letter of good standing ${letterNumber} for ${letter.get("name") || "a member"} withdrawn: ${reason}`,
    });
  });
}
