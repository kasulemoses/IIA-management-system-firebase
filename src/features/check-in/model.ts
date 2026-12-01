import { WorkflowError } from "../../lib/staff/error.ts";
import type { PaymentStatus } from "../registrations/model.ts";

/** Ticket links carry a 32-character random token; only its hash is stored. */
export const ticketTokenFormat = /^[A-Za-z0-9_-]{32}$/;

/** Check-in opens a day before an event starts and stays open until the day after it ends. */
const openBeforeMs = 24 * 3_600_000;
const openAfterMs = 24 * 3_600_000;

export function checkInWindow(event: { startsAt: Date; endsAt: Date }) {
  return { opensAt: new Date(event.startsAt.getTime() - openBeforeMs), closesAt: new Date(event.endsAt.getTime() + openAfterMs) };
}

export function isCheckInOpen(event: { startsAt: Date; endsAt: Date }, now: Date): boolean {
  const { opensAt, closesAt } = checkInWindow(event);
  return now >= opensAt && now <= closesAt;
}

/**
 * Reads the token from whatever the desk captured: the full ticket link from a
 * camera or handheld scanner, or the token on its own. Returns null otherwise.
 */
export function ticketTokenFrom(scanned: unknown): string | null {
  if (typeof scanned !== "string") return null;
  const value = scanned.trim();
  if (ticketTokenFormat.test(value)) return value;
  const match = /\/tickets\/([A-Za-z0-9_-]{32})(?:[/?#]|$)/.exec(value);
  return match ? match[1] : null;
}

const maxPrefix = 20;

/** Lower case, accents removed, letters and digits only, so "Nampijja-Kato" and "nampijja kato" match. */
export function nameWords(name: string): string[] {
  return name.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

/** Uganda numbers compared by their last nine digits: 0772 123456, +256 772 123456 and 772123456 match. */
export function phoneKey(phone: string): string | null {
  const digits = phone.replace(/\D/g, "");
  return digits.length >= 7 ? "p:" + digits.slice(-9) : null;
}

/**
 * Keys stored on each registration so desks can search without reading every
 * entry: name-word prefixes, the phone number, and the invoice number.
 */
export function searchKeys(attendee: { fullName: string; phone: string }, invoiceNumber: string | null): string[] {
  const keys = new Set<string>();
  for (const word of nameWords(attendee.fullName)) {
    for (let length = Math.min(2, word.length); length <= Math.min(word.length, maxPrefix); length++) keys.add(word.slice(0, length));
  }
  const phone = phoneKey(attendee.phone);
  if (phone) keys.add(phone);
  if (invoiceNumber) keys.add(invoiceNumber.toLowerCase());
  return [...keys];
}

export interface AttendeeQuery {
  /** One stored key for the indexed lookup. */
  key: string;
  /** Every typed word must start one of the attendee's name words. */
  words: string[];
}

export function parseAttendeeQuery(value: unknown): AttendeeQuery {
  const text = typeof value === "string" ? value.trim() : "";
  if (/^inv-\d{4}-\d{6}$/i.test(text)) return { key: text.toLowerCase(), words: [] };
  if (/^[+\d\s()-]+$/.test(text)) {
    const key = phoneKey(text);
    if (!key) throw new WorkflowError("Enter at least seven digits of the phone number.");
    return { key, words: [] };
  }
  const words = nameWords(text).slice(0, 5);
  if (!words.length || words.every(w => w.length < 2)) throw new WorkflowError("Enter at least two letters of a name, a phone number or an invoice number.");
  const longest = words.reduce((a, b) => b.length > a.length ? b : a);
  return { key: longest.slice(0, maxPrefix), words };
}

export function matchesQuery(fullName: string, query: AttendeeQuery): boolean {
  const own = nameWords(fullName);
  return query.words.every(word => own.some(name => name.startsWith(word)));
}

/** Shows only enough of a phone number for the desk to confirm it with the person. */
export function maskPhone(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  return digits.length >= 3 ? "••• " + digits.slice(-3) : "";
}

export const deskLimit = 40;

export function validateDesk(value: unknown): string {
  const desk = typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
  if (!desk || desk.length > deskLimit) throw new WorkflowError(`Name this desk (up to ${deskLimit} characters), for example "Desk 2".`);
  return desk;
}

export type CheckInOutcome = "checkedIn" | "alreadyCheckedIn" | "paymentPending";

/**
 * Whether a desk may admit this registration now. Places are held before
 * payment (§9.5), so an unpaid participant is sent to an events officer, who
 * may admit them on the understanding that Finance follows up.
 */
export function checkInOutcome(registration: { checkedIn: boolean; paymentStatus: PaymentStatus },
  options: { admitUnpaid: boolean; canManage: boolean }): CheckInOutcome {
  if (registration.checkedIn) return "alreadyCheckedIn";
  if (registration.paymentStatus === "unpaid") {
    if (!options.admitUnpaid) return "paymentPending";
    if (!options.canManage) throw new WorkflowError("Only an events officer can admit someone whose payment is pending.");
  }
  return "checkedIn";
}

/** Who may reverse a check-in: the person who made it, or an events officer. */
export function requireUndoAllowed(checkIn: { by: { uid: string } } | null, uid: string, canManage: boolean) {
  if (!checkIn) throw new WorkflowError("This person is not checked in.");
  if (checkIn.by.uid !== uid && !canManage) throw new WorkflowError("Only the person who made a check-in, or an events officer, can undo it.");
}
