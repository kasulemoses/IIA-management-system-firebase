import { WorkflowError } from "../../lib/staff/error.ts";
import type { Permission } from "../access/model.ts";
import { addDays, incomeCategories, type IncomeCategory } from "../dashboard/model.ts";
import { memberStatuses, type MemberRecord, type MemberStatus } from "../members/model.ts";
import { paymentMethods, type PaymentMethod } from "../payments/model.ts";
import { organisationKey } from "../reports/model.ts";

/**
 * The reports staff can open and download (questionnaire §11.1). Membership
 * data is for Membership and Management, money for Finance and Management (§11.3).
 */
export const staffReports = {
  members: { label: "Member list", anyOf: ["members.manage", "members.approve"] },
  expiring: { label: "Expiring memberships", anyOf: ["members.manage", "members.approve"] },
  payments: { label: "Payments received", anyOf: ["finance.read"] },
  events: { label: "Events", anyOf: ["registrations.read"] },
} as const satisfies Record<string, { label: string; anyOf: readonly Permission[] }>;
export type StaffReport = keyof typeof staffReports;

export function allowedReports(granted: ReadonlySet<Permission>): StaffReport[] {
  return (Object.keys(staffReports) as StaffReport[]).filter(r => staffReports[r].anyOf.some(p => granted.has(p)));
}

export function isStaffReport(value: unknown): value is StaffReport {
  return typeof value === "string" && Object.hasOwn(staffReports, value);
}

/** Longest period a payments or events report covers, so one report stays one read. */
export const maxPeriodDays = 366;

const isoDate = /^\d{4}-\d{2}-\d{2}$/;
const realDate = (value: string) => isoDate.test(value) && new Date(value + "T00:00:00Z").toISOString().slice(0, 10) === value;

export interface Period { from: string; to: string; start: Date; end: Date }

/** Checks a from–to range of Kampala dates and returns the instants that bound it. */
export function readPeriod(from: unknown, to: unknown): Period {
  if (typeof from !== "string" || !realDate(from) || typeof to !== "string" || !realDate(to)) {
    throw new WorkflowError("Enter the start and end dates of the report.");
  }
  if (to < from) throw new WorkflowError("The end date must be on or after the start date.");
  if (addDays(from, maxPeriodDays - 1) < to) throw new WorkflowError(`A report can cover up to ${maxPeriodDays} days.`);
  return { from, to, start: new Date(from + "T00:00:00+03:00"), end: new Date(addDays(to, 1) + "T00:00:00+03:00") };
}

export interface Count<K = string> { key: K; label: string; count: number }

const byCount = <T extends { count: number; label: string }>(a: T, b: T) => b.count - a.count || a.label.localeCompare(b.label);

/** How many organisations the member list shows by name. */
export const topOrganisations = 15;

export function memberSummary(members: readonly Pick<MemberRecord, "status" | "category" | "organisation">[]) {
  const statuses = new Map<MemberStatus, number>();
  const categories = new Map<string, Count>();
  const organisations = new Map<string, Count>();
  for (const m of members) {
    statuses.set(m.status, (statuses.get(m.status) ?? 0) + 1);
    const category = m.category.trim() || "Not recorded";
    const c = categories.get(category.toLowerCase()) ?? { key: category, label: category, count: 0 };
    c.count++;
    categories.set(category.toLowerCase(), c);
    const key = organisationKey(m.organisation);
    if (key) {
      const o = organisations.get(key) ?? { key, label: m.organisation.trim().replace(/\s+/g, " "), count: 0 };
      o.count++;
      organisations.set(key, o);
    }
  }
  return {
    total: members.length,
    byStatus: (Object.keys(memberStatuses) as MemberStatus[]).map(key => ({ key, label: memberStatuses[key], count: statuses.get(key) ?? 0 })),
    byCategory: [...categories.values()].sort(byCount),
    organisations: {
      distinct: organisations.size,
      top: [...organisations.values()].sort(byCount).slice(0, topOrganisations),
      notGiven: members.filter(m => !organisationKey(m.organisation)).length,
    },
  };
}

/** A member as the reports read them: the register's fields without where they were imported from. */
export type ReportMember = Omit<MemberRecord, "source" | "sourceId"> & { id: string };

export const expiringWindows = [30, 60, 90] as const;

/**
 * Active members whose paid-through date has passed (overdue) or falls within
 * the window. Members with no paid-through date are counted separately so
 * the list is not silently short.
 */
export function expiringMembers<M extends Pick<MemberRecord, "status" | "name" | "paidThrough">>(members: readonly M[], today: string, days: number) {
  const until = addDays(today, days);
  const active = members.filter(m => m.status === "active");
  const byDate = (a: M, b: M) => a.paidThrough!.localeCompare(b.paidThrough!) || a.name.localeCompare(b.name);
  return {
    until,
    overdue: active.filter(m => m.paidThrough && m.paidThrough < today).sort(byDate),
    expiring: active.filter(m => m.paidThrough && m.paidThrough >= today && m.paidThrough <= until).sort(byDate),
    noDate: active.filter(m => !m.paidThrough).length,
  };
}

/** The fields of a receipt that the payments report reads. */
export interface ReportPayment {
  receiptNumber: string;
  issuedAt: Date;
  /** Kampala date the receipt was issued, YYYY-MM-DD. */
  issuedOn: string;
  receivedFrom: string;
  invoiceNumber: string;
  method: PaymentMethod;
  reference: string;
  amountUgx: number;
  category: IncomeCategory;
}

export interface Amount<K = string> { key: K; label: string; count: number; amountUgx: number }

export function paymentSummary(payments: readonly ReportPayment[]) {
  const group = <K extends string>(keyOf: (p: ReportPayment) => K, labelOf: (key: K) => string) => {
    const groups = new Map<K, Amount<K>>();
    for (const p of payments) {
      const key = keyOf(p);
      const row = groups.get(key) ?? { key, label: labelOf(key), count: 0, amountUgx: 0 };
      row.count++;
      row.amountUgx += p.amountUgx;
      groups.set(key, row);
    }
    return [...groups.values()];
  };
  const largest = (a: Amount, b: Amount) => b.amountUgx - a.amountUgx || a.label.localeCompare(b.label);
  const monthName = new Intl.DateTimeFormat("en-UG", { month: "long", year: "numeric", timeZone: "UTC" });
  return {
    count: payments.length,
    totalUgx: payments.reduce((sum, p) => sum + p.amountUgx, 0),
    byCategory: group(p => p.category, k => incomeCategories[k] ?? k).sort(largest),
    byMethod: group(p => p.method, k => paymentMethods[k] ?? k).sort(largest),
    byMonth: group(p => p.issuedOn.slice(0, 7), k => monthName.format(new Date(k + "-01T00:00:00Z"))).sort((a, b) => a.key.localeCompare(b.key)),
  };
}

export const memberColumns = ["IIA Global ID", "Name", "Status", "Category", "Email", "Phone", "Organisation", "Paid through"] as const;
export const expiringColumns = ["IIA Global ID", "Name", "Paid through", "Overdue", "Email", "Phone", "Organisation"] as const;
export const paymentColumns = ["Receipt", "Issued (EAT)", "Received from", "Invoice", "Category", "Method", "Reference", "Amount (UGX)"] as const;
export const eventColumns = ["Event", "Starts (EAT)", "Capacity", "Registered", "Checked in", "Paid", "Awaiting payment"] as const;
export const eventIncomeColumn = "Received (UGX)";
