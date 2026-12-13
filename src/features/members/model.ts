import { wordPrefixes } from "../../lib/text/search.ts";

export const sources = { global: "IIA Global", erp: "EMiCros ERP", legacy: "Hostalite" } as const;
export type Source = keyof typeof sources;

/** Where a register entry came from: an import source, or an approved online application. */
export const registerSources = { ...sources, application: "Online application" } as const;
export type RegisterSource = keyof typeof registerSources;

/** The membership lifecycle the system works with. Only `active` counts as good standing. */
export const memberStatuses = {
  active: "Active",
  expired: "Expired",
  suspended: "Suspended",
  cancelled: "Cancelled",
} as const;
export type MemberStatus = keyof typeof memberStatuses;

/**
 * How source labels map to the lifecycle. Membership should confirm these
 * with each source owner; anything else is held for review.
 */
const statusLabels: Record<string, MemberStatus> = {
  "active": "active", "current": "active", "paid": "active", "paid up": "active", "good standing": "active", "in good standing": "active",
  "inactive": "expired", "expired": "expired", "lapsed": "expired", "not paid": "expired", "unpaid": "expired",
  "suspended": "suspended",
  "cancelled": "cancelled", "canceled": "cancelled", "resigned": "cancelled", "former": "cancelled", "withdrawn": "cancelled",
};

export function mapStatus(value: string): MemberStatus | null {
  return statusLabels[value.trim().toLowerCase().replace(/[\s_-]+/g, " ")] ?? null;
}

export const memberLimits = { id: 150, name: 250, email: 254, phone: 30, organisation: 200, category: 60 } as const;

/** One member's details as held in the register. */
export interface MemberRecord {
  source: RegisterSource;
  sourceId: string;
  /** Issued by IIA Global; null for people still awaiting Global registration. */
  globalId: string | null;
  name: string;
  status: MemberStatus;
  email: string | null;
  phone: string;
  organisation: string;
  category: string;
  /** Last day of the latest paid membership year (June to May), YYYY-MM-DD. */
  paidThrough: string | null;
}

/** Field values as typed or exported, before checking. */
export interface MemberFields {
  sourceId: string;
  globalId: string;
  name: string;
  status: string;
  email: string;
  phone: string;
  organisation: string;
  category: string;
  paidThrough: string;
}

export const issueLabels: Record<string, string> = {
  missing_source_record_id: "Missing source record ID",
  missing_global_member_id: "Missing Global ID",
  repeated_source_record_id: "Source ID repeated in this file",
  repeated_global_member_id: "Global ID repeated in this file",
  repeated_email: "Email repeated in this file",
  long_source_record_id: "Source ID exceeds 150 characters",
  long_global_member_id: "Global ID exceeds 150 characters",
  long_full_name: "Name exceeds 250 characters",
  long_text: "A field is too long",
  unmapped_member_status: "Status needs mapping",
  invalid_email: "Email is not valid",
  invalid_phone: "Phone number is not valid",
  invalid_paid_through: "Paid-through date is not a valid date",
  source_conflict: "Source record differs from the register",
  global_conflict: "Global ID is linked to another record",
  email_conflict: "Email belongs to another member",
  index_conflict: "Existing identity link needs review",
  outside_preview: "Not in the reviewed preview",
};

export const emailFormat = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const phoneFormat = /^\+?[0-9 ()-]{7,30}$/;

function isDate(value: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value + "T00:00:00Z")) &&
    new Date(value + "T00:00:00Z").toISOString().slice(0, 10) === value;
}

/**
 * Checks one member's fields, from a CSV row or a correction. Returns the
 * cleaned record and every problem found; the record is usable only when
 * there are no issues. A missing Global ID is a problem in a bulk import, but
 * a reviewer may knowingly accept a member without one.
 */
export function checkMemberFields(source: Source, fields: MemberFields, options: { requireGlobalId: boolean }) {
  const clean = (value: unknown) => typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
  const issues: string[] = [];
  const sourceId = clean(fields.sourceId);
  const globalId = clean(fields.globalId);
  const name = clean(fields.name);
  const email = clean(fields.email).toLowerCase();
  const phone = clean(fields.phone);
  const organisation = clean(fields.organisation);
  const category = clean(fields.category);
  const paidThrough = clean(fields.paidThrough);
  const status = mapStatus(clean(fields.status));

  if (!sourceId) issues.push("missing_source_record_id");
  if (sourceId.length > memberLimits.id) issues.push("long_source_record_id");
  if (!globalId && options.requireGlobalId) issues.push("missing_global_member_id");
  if (globalId.length > memberLimits.id) issues.push("long_global_member_id");
  if (name.length > memberLimits.name) issues.push("long_full_name");
  if (!status) issues.push("unmapped_member_status");
  if (email && (email.length > memberLimits.email || !emailFormat.test(email))) issues.push("invalid_email");
  if (phone && !phoneFormat.test(phone)) issues.push("invalid_phone");
  if (organisation.length > memberLimits.organisation || category.length > memberLimits.category) issues.push("long_text");
  if (paidThrough && !isDate(paidThrough)) issues.push("invalid_paid_through");

  const record: MemberRecord = {
    source, sourceId, globalId: globalId || null, name, status: status ?? "expired", email: email || null,
    phone, organisation, category, paidThrough: paidThrough || null,
  };
  return { record, issues };
}

/** Whether a stored member already holds exactly these details. */
export function sameMember(stored: Partial<MemberRecord>, record: MemberRecord): boolean {
  const keys: (keyof MemberRecord)[] = ["sourceId", "globalId", "name", "status", "email", "phone", "organisation", "category", "paidThrough"];
  // Blank, null and absent all mean "not recorded", so older records compare cleanly.
  const value = (v: unknown) => v === undefined || v === null || v === "" ? null : v;
  return keys.every(key => value(stored[key]) === value(record[key]));
}

/** Keys for finding a member by name prefixes, email or Global ID. */
export function memberSearchKeys(record: Pick<MemberRecord, "name" | "email" | "globalId">): string[] {
  const keys = new Set(wordPrefixes(record.name));
  if (record.email) keys.add("e:" + record.email);
  if (record.globalId) keys.add("g:" + record.globalId.toLowerCase());
  return [...keys];
}

export type Decision = "ready" | "existing" | "held";

export interface ImportRow {
  row: number;
  fields: MemberFields;
  record: MemberRecord;
  decision: Decision;
  issues: string[];
}

export interface Totals { imported: number; existing: number; held: number }

export function countDecisions(rows: { decision: Decision }[]) {
  const counts = { ready: 0, existing: 0, held: 0 };
  for (const row of rows) counts[row.decision]++;
  return counts;
}

/** A row set aside during import, and how it was settled. */
export type ExceptionState = "open" | "pendingApproval" | "imported" | "dismissed";
export const exceptionStateLabels: Record<ExceptionState, string> = {
  open: "To review", pendingApproval: "Awaiting approval", imported: "Imported", dismissed: "Dismissed",
};
