import type { PaymentMethod } from "../payments/model.ts";
import type { Attendance, PaymentStatus } from "../registrations/model.ts";

/** The fields of one registration that the event report reads. */
export interface ReportEntry {
  fullName: string;
  certificateName: string;
  email: string;
  phone: string;
  organisation: string;
  jobTitle: string;
  memberNumber: string | null;
  memberVerified: boolean;
  ticketName: string;
  priceUgx: number;
  attendance: Attendance;
  paymentStatus: PaymentStatus;
  invoiceNumber: string | null;
  receiptNumber: string | null;
  registeredAt: Date | null;
  checkedInAt: Date | null;
  checkInDesk: string | null;
  admittedUnpaid: boolean;
}

export interface ReportReceipt { method: PaymentMethod; amountUgx: number }

export interface Tally { label: string; count: number }

export interface EventReport {
  ended: boolean;
  totals: {
    registered: number;
    paid: number;
    unpaid: number;
    free: number;
    inPerson: number;
    online: number;
    checkedIn: number;
    /** In-person participants not checked in; no-shows once the event has ended. */
    notCheckedIn: number;
    admittedUnpaid: number;
  };
  tickets: { name: string; registered: number; checkedIn: number }[];
  members: { verified: number; others: number };
  organisations: { distinct: number; top: Tally[]; notGiven: number };
  /** Present only for staff who may see financial figures (§11.3). */
  finance?: {
    invoicedUgx: number;
    receivedUgx: number;
    outstandingUgx: number;
    byMethod: { method: PaymentMethod; count: number; amountUgx: number }[];
  };
}

const topOrganisations = 10;

/** Groups "Example Ltd", " example  ltd" and "EXAMPLE LTD" together, keeping the first spelling seen. */
export function organisationKey(name: string) {
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}

export function buildEventReport(entries: ReportEntry[], receipts: ReportReceipt[], event: { endsAt: Date },
  now: Date, includeFinance: boolean): EventReport {
  const count = (test: (e: ReportEntry) => boolean) => entries.filter(test).length;

  const tickets = new Map<string, { name: string; registered: number; checkedIn: number }>();
  for (const entry of entries) {
    const row = tickets.get(entry.ticketName) ?? { name: entry.ticketName, registered: 0, checkedIn: 0 };
    row.registered++;
    if (entry.checkedInAt) row.checkedIn++;
    tickets.set(entry.ticketName, row);
  }

  const organisations = new Map<string, Tally>();
  for (const entry of entries) {
    const key = organisationKey(entry.organisation);
    if (!key) continue;
    const row = organisations.get(key) ?? { label: entry.organisation.trim().replace(/\s+/g, " "), count: 0 };
    row.count++;
    organisations.set(key, row);
  }

  const report: EventReport = {
    ended: now > event.endsAt,
    totals: {
      registered: entries.length,
      paid: count(e => e.paymentStatus === "paid"),
      unpaid: count(e => e.paymentStatus === "unpaid"),
      free: count(e => e.paymentStatus === "notRequired"),
      inPerson: count(e => e.attendance === "inPerson"),
      online: count(e => e.attendance === "online"),
      checkedIn: count(e => e.checkedInAt !== null),
      notCheckedIn: count(e => e.attendance === "inPerson" && e.checkedInAt === null),
      admittedUnpaid: count(e => e.checkedInAt !== null && e.admittedUnpaid),
    },
    tickets: [...tickets.values()].sort((a, b) => b.registered - a.registered || a.name.localeCompare(b.name)),
    members: { verified: count(e => e.memberVerified), others: count(e => !e.memberVerified) },
    organisations: {
      distinct: organisations.size,
      top: [...organisations.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label)).slice(0, topOrganisations),
      notGiven: count(e => !organisationKey(e.organisation)),
    },
  };

  if (includeFinance) {
    const byMethod = new Map<PaymentMethod, { method: PaymentMethod; count: number; amountUgx: number }>();
    for (const receipt of receipts) {
      const row = byMethod.get(receipt.method) ?? { method: receipt.method, count: 0, amountUgx: 0 };
      row.count++;
      row.amountUgx += receipt.amountUgx;
      byMethod.set(receipt.method, row);
    }
    const sum = (test: (e: ReportEntry) => boolean) => entries.filter(test).reduce((total, e) => total + e.priceUgx, 0);
    report.finance = {
      invoicedUgx: sum(e => e.priceUgx > 0),
      receivedUgx: receipts.reduce((total, r) => total + r.amountUgx, 0),
      outstandingUgx: sum(e => e.paymentStatus === "unpaid"),
      byMethod: [...byMethod.values()].sort((a, b) => b.amountUgx - a.amountUgx),
    };
  }
  return report;
}

/**
 * One CSV cell. Text that a spreadsheet would run as a formula (starting
 * with = + - @, tab or carriage return) is prefixed with an apostrophe, so a
 * participant cannot plant a formula in the attendee list.
 */
export function csvCell(value: string | number | boolean | null): string {
  if (value === null) return "";
  let text = typeof value === "boolean" ? (value ? "Yes" : "No") : String(value);
  if (typeof value === "string" && /^[=+\-@\t\r]/.test(text)) text = "'" + text;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** CSV with a byte-order mark and CRLF line ends, which Excel opens directly with accents intact. */
export function toCsv(rows: (string | number | boolean | null)[][]): string {
  return "﻿" + rows.map(row => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

const sheetTime = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Africa/Kampala", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

/** Kampala time as "2027-05-10 09:15", which spreadsheets sort and read as a date. */
export function sheetDateTime(value: Date | null): string | null {
  if (!value) return null;
  const parts = Object.fromEntries(sheetTime.formatToParts(value).map(p => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`;
}

export const attendeeColumns = [
  "Full name", "Name on certificate", "Email", "Phone", "Organisation", "Job title", "IIA member number", "Member verified",
  "Ticket", "Price (UGX)", "Attending", "Payment", "Invoice", "Receipt", "Registered (EAT)", "Checked in (EAT)", "Check-in desk",
] as const;
