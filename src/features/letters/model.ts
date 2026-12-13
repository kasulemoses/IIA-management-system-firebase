import type { MemberStatus } from "../members/model.ts";

/**
 * Letters of good standing (§2, §4): confirm that the annual subscription is
 * paid and that the member is bound by the IIA Code of Ethics.
 */

export type Eligibility =
  | { eligible: true; validUntil: string }
  | { eligible: false; reason: string };

/**
 * Only a member who is active and paid up today qualifies. A member in the
 * grace period keeps member prices but cannot get a letter (assumed).
 */
export function letterEligibility(member: { status: MemberStatus; paidThrough: string | null }, today: string): Eligibility {
  if (member.status === "suspended" || member.status === "cancelled") {
    return { eligible: false, reason: `Your membership is ${member.status}. Contact the Membership office.` };
  }
  if (!member.paidThrough) {
    return { eligible: false, reason: "We have no record of your subscription payment yet. Renew below, or contact the Membership office if you have paid." };
  }
  if (member.status !== "active" || member.paidThrough < today) {
    return { eligible: false, reason: "A letter of good standing is available once your subscription is renewed." };
  }
  return { eligible: true, validUntil: member.paidThrough };
}

export function formatLetterNumber(year: number, sequence: number): string {
  if (!Number.isInteger(sequence) || sequence < 1 || sequence > 99_999) throw new Error("Letter sequence out of range.");
  return `GS-${year}-${String(sequence).padStart(5, "0")}`;
}
export const letterNumberFormat = /^GS-\d{4}-\d{5}$/;

/** Letters without 0/O, 1/I/L so a code can be read off paper and typed. */
const codeAlphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const codeLength = 10;

/** A verification code from `bytes` (at least `codeLength` random bytes). */
export function verificationCode(bytes: Uint8Array): string {
  if (bytes.length < codeLength) throw new Error("Not enough random bytes.");
  // 256 is not a multiple of 31; the tiny bias this leaves is irrelevant at 49 bits.
  return Array.from(bytes.slice(0, codeLength), b => codeAlphabet[b % codeAlphabet.length]).join("");
}

/** Accepts the code as people type it: any case, with spaces or dashes. */
export function normaliseCode(input: string): string | null {
  const code = String(input ?? "").toUpperCase().replace(/[\s-]/g, "");
  return code.length === codeLength && [...code].every(c => codeAlphabet.includes(c)) ? code : null;
}
/** Shown on the letter in two groups of five, for reading aloud. */
export const displayCode = (code: string) => `${code.slice(0, 5)}-${code.slice(5)}`;

export type LetterStatus = "valid" | "expired" | "withdrawn";
export const letterStatusLabels: Record<LetterStatus, string> = { valid: "Valid", expired: "Expired", withdrawn: "Withdrawn" };

/**
 * What a verifier is told today. A withdrawn letter, or one whose holder has
 * since been suspended or cancelled, is no longer relied on.
 */
export function letterStatus(letter: { validUntil: string; withdrawn: boolean }, memberStatus: MemberStatus | null, today: string): LetterStatus {
  if (letter.withdrawn || memberStatus === "suspended" || memberStatus === "cancelled") return "withdrawn";
  return today > letter.validUntil ? "expired" : "valid";
}

/** Up to 120 characters, single line; empty means "To whom it may concern". */
export function readAddressee(input: unknown): string {
  const value = String(input ?? "").replace(/\s+/g, " ").trim();
  if (value.length > 120) throw new RangeError("Keep the addressee to 120 characters.");
  return value;
}

/** Who signs letters; set with IIA_LETTER_SIGNATORY_NAME and IIA_LETTER_SIGNATORY_TITLE. */
export function signatory(env: Record<string, string | undefined> = process.env) {
  return {
    name: env.IIA_LETTER_SIGNATORY_NAME?.trim() || "Membership Office",
    title: env.IIA_LETTER_SIGNATORY_TITLE?.trim() || "Institute of Internal Auditors Uganda",
  };
}
