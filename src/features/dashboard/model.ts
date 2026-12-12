import type { Permission } from "../access/model.ts";
import type { MemberStatus } from "../members/model.ts";
import type { PaymentMethod } from "../payments/model.ts";

/**
 * What each part of the staff overview needs (questionnaire §11, with §11.3
 * limiting income figures to Finance and Management). A section is shown
 * when the person holds any one of its permissions.
 */
export const dashboardSections = {
  members: ["members.manage", "members.approve"],
  payments: ["payments.record", "payments.approve", "finance.read"],
  income: ["finance.read"],
  events: ["registrations.read"],
  activity: ["activity.read"],
} as const satisfies Record<string, readonly Permission[]>;

export type DashboardSection = keyof typeof dashboardSections;

export function visibleSections(granted: ReadonlySet<Permission>): Set<DashboardSection> {
  return new Set((Object.keys(dashboardSections) as DashboardSection[])
    .filter(section => dashboardSections[section].some(p => granted.has(p))));
}

/**
 * Income is grouped by what the invoice was for. Each new kind of invoice
 * (subscriptions, application fees) adds its category here.
 */
export const incomeCategories = {
  events: "Event registrations",
  applications: "Membership applications",
  subscriptions: "Membership subscriptions",
  other: "Other",
} as const;
export type IncomeCategory = keyof typeof incomeCategories;

export function incomeCategory(source: { type?: unknown } | null | undefined): IncomeCategory {
  if (source?.type === "eventRegistration") return "events";
  if (source?.type === "membershipApplication") return "applications";
  if (source?.type === "subscription") return "subscriptions";
  return "other";
}

/** Days before a paid-through date when a member counts as "expiring soon". */
export const expiringWindowDays = 60;

/** One Kampala day of confirmed income, as kept in `incomeDays/{YYYY-MM-DD}`. */
export interface IncomeDay {
  date: string;
  totalUgx: number;
  count: number;
  byCategory: Partial<Record<IncomeCategory, number>>;
  byMethod: Partial<Record<PaymentMethod, number>>;
}

export interface IncomePeriod { totalUgx: number; count: number }

export interface IncomeSummary {
  today: IncomePeriod;
  month: IncomePeriod;
  year: IncomePeriod;
  /** This year's income, largest first. */
  byCategory: { category: IncomeCategory; amountUgx: number }[];
  byMethod: { method: PaymentMethod; amountUgx: number }[];
}

/** The calendar boundaries, as Kampala dates (YYYY-MM-DD), that the income totals use. */
export function incomePeriods(today: string) {
  return { today, monthStart: today.slice(0, 8) + "01", yearStart: today.slice(0, 5) + "01-01" };
}

/** Adds up confirmed income for today, this month and this calendar year. Days outside the year are ignored. */
export function summariseIncome(days: readonly IncomeDay[], today: string): IncomeSummary {
  const { monthStart, yearStart } = incomePeriods(today);
  const empty = (): IncomePeriod => ({ totalUgx: 0, count: 0 });
  const summary = { today: empty(), month: empty(), year: empty() };
  const categories = new Map<IncomeCategory, number>();
  const methods = new Map<PaymentMethod, number>();
  for (const day of days) {
    if (day.date < yearStart || day.date > today) continue;
    const periods = [summary.year, ...(day.date >= monthStart ? [summary.month] : []), ...(day.date === today ? [summary.today] : [])];
    for (const period of periods) { period.totalUgx += day.totalUgx; period.count += day.count; }
    for (const [key, amount] of Object.entries(day.byCategory)) categories.set(key as IncomeCategory, (categories.get(key as IncomeCategory) ?? 0) + amount);
    for (const [key, amount] of Object.entries(day.byMethod)) methods.set(key as PaymentMethod, (methods.get(key as PaymentMethod) ?? 0) + amount);
  }
  const largestFirst = <K>(map: Map<K, number>) => [...map].filter(([, amount]) => amount > 0).sort((a, b) => b[1] - a[1]);
  return {
    ...summary,
    byCategory: largestFirst(categories).map(([category, amountUgx]) => ({ category, amountUgx })),
    byMethod: largestFirst(methods).map(([method, amountUgx]) => ({ method, amountUgx })),
  };
}

/** Adds whole days to a YYYY-MM-DD date. */
export function addDays(date: string, days: number): string {
  return new Date(Date.parse(date + "T00:00:00Z") + days * 86_400_000).toISOString().slice(0, 10);
}

export interface EventCapacity {
  registered: number;
  capacity: number | null;
}

/** Places left, never below zero; null when the event has no limit. */
export function placesLeft({ registered, capacity }: EventCapacity): number | null {
  return capacity === null ? null : Math.max(0, capacity - registered);
}

export type MemberCounts = Record<MemberStatus, number>;
