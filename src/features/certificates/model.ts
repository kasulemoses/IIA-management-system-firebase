import type { PaymentStatus } from "../registrations/model.ts";

/**
 * Attendance certificates and CPD (§5): issued automatically after the event,
 * only to participants who attended and are fully paid. CPD hours count once
 * payment is made.
 */

export type CertificateEligibility = "eligible" | "notEnded" | "notAttended" | "unpaid";

/**
 * In-person participants qualify once checked in at a desk. Online
 * participants cannot be checked in, so they count as attending once
 * registered (assumed until online attendance can be confirmed).
 */
export function certificateEligibility(
  entry: { checkedIn: boolean; online: boolean; paymentStatus: PaymentStatus },
  event: { endsAt: Date },
  now: Date,
): CertificateEligibility {
  if (event.endsAt > now) return "notEnded";
  if (!entry.checkedIn && !entry.online) return "notAttended";
  return entry.paymentStatus === "unpaid" ? "unpaid" : "eligible";
}

export function formatCertificateNumber(year: number, sequence: number): string {
  if (!Number.isInteger(sequence) || sequence < 1 || sequence > 999_999) throw new Error("Certificate sequence out of range.");
  return `CERT-${year}-${String(sequence).padStart(6, "0")}`;
}
export const certificateNumberFormat = /^CERT-\d{4}-\d{6}$/;

/** How far back the daily run looks for ended events, so late payers still get their certificate. */
export const issueWindowDays = 400;

export interface CpdEntry {
  /** Kampala date of the event, YYYY-MM-DD. */
  date: string;
  title: string;
  hours: number;
  source: "certificate" | "imported";
}

/**
 * CPD hours per calendar year, newest first (assumed: IIA reporting runs
 * January to December). Imported attendance counts only where it recorded hours.
 */
export function cpdByYear(entries: readonly CpdEntry[]) {
  const years = new Map<number, { year: number; hours: number; entries: CpdEntry[] }>();
  for (const entry of [...entries].sort((a, b) => b.date.localeCompare(a.date))) {
    const year = Number(entry.date.slice(0, 4));
    const bucket = years.get(year) ?? { year, hours: 0, entries: [] };
    bucket.hours = Math.round((bucket.hours + entry.hours) * 100) / 100;
    bucket.entries.push(entry);
    years.set(year, bucket);
  }
  return [...years.values()].sort((a, b) => b.year - a.year);
}

/** "3 hours", "1 hour", "2.5 hours". */
export const formatHours = (hours: number) => `${hours.toLocaleString("en-UG", { maximumFractionDigits: 2 })} ${hours === 1 ? "hour" : "hours"}`;
