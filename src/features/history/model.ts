import { createHash } from "node:crypto";
import { parse } from "csv-parse/sync";
import { WorkflowError } from "../../lib/staff/error.ts";
import { emailFormat } from "../members/model.ts";

/**
 * History brought over from the old systems (§7): payments from the EMiCros
 * ERP, the most accurate financial source, and past event attendance from the
 * Hostalite events app. History is a record of what happened; it never marks a
 * current invoice paid or changes a member's status.
 */
export const historyKinds = {
  payments: { label: "EMiCros ERP payment history", short: "ERP payments" },
  attendance: { label: "Hostalite past event attendance", short: "Past attendance" },
} as const;
export type HistoryKind = keyof typeof historyKinds;

export const historyLimits = { rows: 5000, bytes: 2 * 1024 * 1024, text: 200, notes: 500, maxAmountUgx: 1_000_000_000, maxCpdHours: 100 } as const;

export interface PaymentHistory {
  reference: string;
  paidOn: string;
  amountUgx: number;
  purpose: string;
  method: string;
  period: string;
  payerName: string;
  globalId: string | null;
  email: string | null;
  notes: string;
}

export interface AttendanceHistory {
  eventTitle: string;
  eventDate: string;
  name: string;
  organisation: string;
  globalId: string | null;
  email: string | null;
  /** null when the old system recorded the registration but not whether the person came. */
  attended: boolean | null;
  cpdHours: number | null;
}

export type HistoryRecord = PaymentHistory | AttendanceHistory;

export const historyIssueLabels: Record<string, string> = {
  missing_reference: "Missing ERP reference",
  missing_paid_on: "Missing payment date",
  invalid_paid_on: "Payment date is not a valid date (use YYYY-MM-DD)",
  invalid_amount: "Amount is not a whole number of shillings above zero",
  missing_purpose: "Missing purpose",
  missing_event_title: "Missing event title",
  missing_event_date: "Missing event date",
  invalid_event_date: "Event date is not a valid date (use YYYY-MM-DD)",
  missing_name: "Missing attendee name",
  invalid_email: "Email is not valid",
  invalid_attended: "Attended must be yes, no or blank",
  invalid_cpd_hours: "CPD hours must be a number from 0 to 100",
  long_text: "A field is too long",
  repeated_in_file: "Same record appears earlier in this file",
  differs_from_earlier_import: "Already imported with different details",
};

interface Column { name: string; required?: boolean }
export const historyColumns: Record<HistoryKind, Column[]> = {
  payments: [
    { name: "erp_reference", required: true }, { name: "paid_on", required: true }, { name: "amount_ugx", required: true },
    { name: "purpose", required: true }, { name: "global_member_id" }, { name: "email" }, { name: "payer_name" },
    { name: "method" }, { name: "period" }, { name: "notes" },
  ],
  attendance: [
    { name: "event_title", required: true }, { name: "event_date", required: true }, { name: "full_name", required: true },
    { name: "email" }, { name: "global_member_id" }, { name: "organisation" }, { name: "attended" }, { name: "cpd_hours" },
  ],
};

export interface HistoryRow { row: number; key: string; record: HistoryRecord; issues: string[] }

const clean = (value: string | undefined) => (value ?? "").trim().replace(/\s+/g, " ");
const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

export function isDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + "T00:00:00Z");
  // Rejects impossible dates such as 2024-13-01 or 2025-02-30 rather than letting them roll over.
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** "150,000", "150000" and "UGX 150,000" all read as 150000; anything else is not a valid amount. */
export function readAmount(value: string): number | null {
  const digits = value.replace(/^ugx\s*/i, "").replace(/,/g, "");
  if (!/^\d+$/.test(digits)) return null;
  const amount = Number(digits);
  return amount > 0 && amount <= historyLimits.maxAmountUgx ? amount : null;
}

/** yes/no in the forms old exports use; blank means "not recorded". `undefined` means unreadable. */
export function readAttended(value: string): boolean | null | undefined {
  const v = value.toLowerCase();
  if (!v) return null;
  if (["yes", "y", "true", "1", "attended", "present"].includes(v)) return true;
  if (["no", "n", "false", "0", "absent", "no show", "no-show"].includes(v)) return false;
  return undefined;
}

/**
 * Who a history row belongs to. A Global ID is the stronger link, so a row
 * that has one is matched on it alone; the email is used only when there is
 * no Global ID. Stored as `matchEmail` so a single-field query finds it.
 */
export function matchKeys(record: Pick<HistoryRecord, "globalId" | "email">) {
  return { globalId: record.globalId, matchEmail: record.globalId ? null : record.email };
}

function checkPayment(get: (c: string) => string) {
  const issues: string[] = [];
  const reference = get("erp_reference");
  const paidOn = get("paid_on");
  const amount = readAmount(get("amount_ugx"));
  const email = get("email").toLowerCase();
  const record: PaymentHistory = {
    reference, paidOn, amountUgx: amount ?? 0, purpose: get("purpose"), method: get("method"), period: get("period"),
    payerName: get("payer_name"), globalId: get("global_member_id") || null, email: email || null, notes: get("notes"),
  };
  if (!reference) issues.push("missing_reference");
  if (!paidOn) issues.push("missing_paid_on"); else if (!isDate(paidOn)) issues.push("invalid_paid_on");
  if (amount === null) issues.push("invalid_amount");
  if (!record.purpose) issues.push("missing_purpose");
  if (email && !emailFormat.test(email)) issues.push("invalid_email");
  if ([reference, record.purpose, record.method, record.period, record.payerName, record.globalId ?? "", email].some(v => v.length > historyLimits.text) ||
      record.notes.length > historyLimits.notes) issues.push("long_text");
  // The ERP reference identifies a transaction, so importing a file twice never doubles a payment.
  return { key: sha256(JSON.stringify(["erp", reference])), record, issues };
}

function checkAttendance(get: (c: string) => string) {
  const issues: string[] = [];
  const email = get("email").toLowerCase();
  const attended = readAttended(get("attended"));
  const hours = get("cpd_hours");
  const cpdHours = hours === "" ? null : Number(hours);
  const record: AttendanceHistory = {
    eventTitle: get("event_title"), eventDate: get("event_date"), name: get("full_name"), organisation: get("organisation"),
    globalId: get("global_member_id") || null, email: email || null, attended: attended ?? null, cpdHours,
  };
  if (!record.eventTitle) issues.push("missing_event_title");
  if (!record.eventDate) issues.push("missing_event_date"); else if (!isDate(record.eventDate)) issues.push("invalid_event_date");
  if (!record.name) issues.push("missing_name");
  if (email && !emailFormat.test(email)) issues.push("invalid_email");
  if (attended === undefined) issues.push("invalid_attended");
  if (cpdHours !== null && !(Number.isFinite(cpdHours) && cpdHours >= 0 && cpdHours <= historyLimits.maxCpdHours)) issues.push("invalid_cpd_hours");
  if ([record.eventTitle, record.name, record.organisation, record.globalId ?? "", email].some(v => v.length > historyLimits.text)) issues.push("long_text");
  // One person once per event: identified by event title and date, then email, Global ID or name.
  const person = email || (record.globalId ? "g:" + record.globalId : "n:" + record.name.toLowerCase());
  return { key: sha256(JSON.stringify(["attendance", record.eventTitle.toLowerCase(), record.eventDate, person])), record, issues };
}

/**
 * Reads an export. Rows are numbered from 1 after the header, as the source
 * owner sees them in a spreadsheet; every row's problems are listed rather
 * than thrown, so one preview shows everything to fix.
 */
export function readHistoryRows(kind: HistoryKind, csv: string): HistoryRow[] {
  let records: string[][];
  try {
    records = parse(csv, { bom: true, skip_empty_lines: true, relax_column_count: false });
  } catch {
    throw new WorkflowError("The CSV is malformed. Check quoted fields and the number of columns.");
  }
  const columns = historyColumns[kind];
  const headers = (records.shift() ?? []).map(h => clean(h).toLowerCase());
  const known = columns.map(c => c.name);
  const repeated = headers.find((h, i) => known.includes(h) && headers.indexOf(h) !== i);
  const missing = columns.filter(c => c.required && !headers.includes(c.name));
  if (missing.length || repeated) {
    throw new WorkflowError(`Include one column each for ${columns.filter(c => c.required).map(c => c.name).join(", ")}. ` +
      `Optional columns: ${columns.filter(c => !c.required).map(c => c.name).join(", ")}.`);
  }
  const seen = new Set<string>();
  return records.map((values, index) => {
    const get = (column: string) => { const at = headers.indexOf(column); return at === -1 ? "" : clean(values[at]); };
    const checked = kind === "payments" ? checkPayment(get) : checkAttendance(get);
    if (!checked.issues.length) {
      if (seen.has(checked.key)) checked.issues.push("repeated_in_file");
      seen.add(checked.key);
    }
    return { row: index + 1, ...checked };
  });
}

/** Whether a stored history record holds exactly these details. */
export function sameHistory(stored: Record<string, unknown>, record: HistoryRecord): boolean {
  return Object.entries(record).every(([key, value]) => (stored[key] ?? null) === value);
}
