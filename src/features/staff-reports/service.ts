import "server-only";
import { AggregateField, Timestamp, type DocumentSnapshot, type Firestore } from "firebase-admin/firestore";
import { recordActivity, type ActivityArea } from "../../lib/staff/activity.ts";
import { staffContext, type StaffContext } from "../../lib/staff/context.ts";
import { WorkflowError } from "../../lib/staff/error.ts";
import { kampalaToday } from "../../lib/format/dates.ts";
import { permissionsOf, type Permission } from "../access/model.ts";
import { readStaffRecord } from "../access/store.ts";
import { incomeCategories, incomeCategory, type IncomeCategory } from "../dashboard/model.ts";
import { parsePublicEvent } from "../events/public-event-record.ts";
import { memberStatuses, type MemberStatus } from "../members/model.ts";
import { paymentMethods } from "../payments/model.ts";
import { sheetDateTime, toCsv } from "../reports/model.ts";
import {
  allowedReports, eventColumns, eventIncomeColumn, expiringColumns, expiringMembers, expiringWindows, isStaffReport,
  memberColumns, memberSummary, paymentColumns, paymentSummary, readPeriod, staffReports,
  type Period, type ReportMember, type ReportPayment, type StaffReport,
} from "./model.ts";

const adminDate = (value: unknown) => value instanceof Timestamp ? value.toDate() : null;
/** Well above IIA Uganda's ~1,000 members; past this the report needs paging. */
const maxMembers = 5_000;
const maxPayments = 10_000;
const maxEvents = 100;

export interface ReportRequest {
  /** Member list: one status, or every member. */
  status?: MemberStatus | "all";
  /** Expiring memberships: days ahead. */
  days?: number;
  /** Payments and events: Kampala dates, YYYY-MM-DD. */
  from?: string;
  to?: string;
}

/** Requests come from the browser, so anything that is not a plain object counts as no options. */
function readRequest(request: unknown): ReportRequest {
  return request && typeof request === "object" && !Array.isArray(request) ? request as ReportRequest : {};
}

async function reportAccess(token: string, report: unknown) {
  const ctx = await staffContext(token);
  const granted = permissionsOf(readStaffRecord(await ctx.access.get()), new Date());
  if (!isStaffReport(report)) throw new WorkflowError("Choose a report.");
  if (!allowedReports(granted).includes(report)) throw new WorkflowError("Your account cannot open this report.");
  return { ctx, granted };
}

/** The reports this person may open, for the Reports workspace. */
export async function availableReports(token: string) {
  const ctx = await staffContext(token);
  const granted = permissionsOf(readStaffRecord(await ctx.access.get()), new Date());
  return { reports: allowedReports(granted).map(id => ({ id, label: staffReports[id].label })), today: kampalaToday() };
}

async function loadMembers(db: Firestore, status: MemberStatus | "all") {
  let query = db.collection("members").select("globalId", "name", "status", "email", "phone", "organisation", "category", "paidThrough");
  if (status !== "all") query = query.where("status", "==", status);
  const page = await query.limit(maxMembers + 1).get();
  if (page.size > maxMembers) throw new WorkflowError("The register is too large for one report. Choose a single status.");
  const text = (doc: DocumentSnapshot, key: string) => String(doc.get(key) ?? "");
  return page.docs.map(doc => ({
    id: doc.id, globalId: doc.get("globalId") || null, name: text(doc, "name"), status: doc.get("status") as MemberStatus,
    email: doc.get("email") || null, phone: text(doc, "phone"), organisation: text(doc, "organisation"),
    category: text(doc, "category"), paidThrough: doc.get("paidThrough") || null,
  } satisfies ReportMember)).sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

function readStatus(value: unknown): MemberStatus | "all" {
  if (value === undefined || value === "all") return "all";
  if (typeof value === "string" && Object.hasOwn(memberStatuses, value)) return value as MemberStatus;
  throw new WorkflowError("Choose a membership status.");
}

function readDays(value: unknown): number {
  if (value === undefined) return 60;
  if (!expiringWindows.includes(value as never)) throw new WorkflowError("Choose how far ahead to look.");
  return value as number;
}

async function loadPayments(db: Firestore, period: Period): Promise<ReportPayment[]> {
  const page = await db.collection("receipts")
    .where("issuedAt", ">=", Timestamp.fromDate(period.start)).where("issuedAt", "<", Timestamp.fromDate(period.end))
    .orderBy("issuedAt").limit(maxPayments + 1).get();
  if (page.size > maxPayments) throw new WorkflowError("Too many payments for one report. Choose a shorter period.");
  // Receipts issued before categories were recorded take theirs from the invoice.
  const missing = page.docs.filter(doc => !doc.get("category"));
  const invoiceCategory = new Map<string, IncomeCategory>();
  for (let i = 0; i < missing.length; i += 300) {
    const invoices = await db.getAll(...missing.slice(i, i + 300).map(doc => db.doc(`invoices/${doc.get("invoiceNumber")}`)));
    for (const invoice of invoices) invoiceCategory.set(invoice.id, incomeCategory(invoice.get("source")));
  }
  return page.docs.map(doc => {
    const issuedAt = adminDate(doc.get("issuedAt")) ?? period.start;
    const stored = doc.get("category");
    return {
      receiptNumber: doc.id, issuedAt, issuedOn: kampalaToday(issuedAt),
      receivedFrom: String(doc.get("receivedFrom.name") ?? ""), invoiceNumber: String(doc.get("invoiceNumber") ?? ""),
      method: doc.get("method"), reference: String(doc.get("reference") ?? ""), amountUgx: Number(doc.get("amountUgx") ?? 0),
      category: Object.hasOwn(incomeCategories, stored) ? stored : invoiceCategory.get(String(doc.get("invoiceNumber"))) ?? "other",
    };
  });
}

async function loadEvents(db: Firestore, period: Period, withIncome: boolean) {
  const page = await db.collection("publicEvents")
    .where("startsAt", ">=", Timestamp.fromDate(period.start)).where("startsAt", "<", Timestamp.fromDate(period.end))
    .orderBy("startsAt").limit(maxEvents + 1).get();
  if (page.size > maxEvents) throw new WorkflowError("Too many events for one report. Choose a shorter period.");
  return Promise.all(page.docs.map(async doc => {
    const event = parsePublicEvent(doc.id, doc.data(), adminDate);
    const entries = db.collection(`eventRegistrations/${event.slug}/entries`);
    const paid = entries.where("payment.status", "==", "paid");
    const [stats, checkedIn, paidTotals, unpaid] = await Promise.all([
      db.doc(`eventRegistrations/${event.slug}`).get(),
      entries.where("checkedIn", "==", true).count().get(),
      paid.aggregate({ count: AggregateField.count(), amount: AggregateField.sum("payment.amountUgx") }).get(),
      entries.where("payment.status", "==", "unpaid").count().get(),
    ]);
    return {
      slug: event.slug, title: event.title, startsAt: event.startsAt.toISOString(), capacity: event.capacity,
      registered: Number(stats.get("registered") ?? 0), checkedIn: checkedIn.data().count,
      paid: paidTotals.data().count, unpaid: unpaid.data().count,
      receivedUgx: withIncome ? paidTotals.data().amount : null,
    };
  }));
}

/** One report for the screen and for printing (§11, "Export reports to Excel / PDF"). */
export async function staffReport(token: string, report: StaffReport, request?: ReportRequest) {
  return buildReport(await reportAccess(token, report), report, readRequest(request));
}

async function buildReport({ ctx, granted }: Awaited<ReturnType<typeof reportAccess>>, report: StaffReport, request: ReportRequest) {
  const generatedAt = new Date().toISOString();
  const today = kampalaToday();
  switch (report) {
    case "members": {
      const status = readStatus(request.status);
      const members = await loadMembers(ctx.db, status);
      return { report, generatedAt, status, summary: memberSummary(members), members } as const;
    }
    case "expiring": {
      const days = readDays(request.days);
      return { report, generatedAt, today, days, ...expiringMembers(await loadMembers(ctx.db, "active"), today, days) } as const;
    }
    case "payments": {
      const period = readPeriod(request.from, request.to);
      const payments = await loadPayments(ctx.db, period);
      return {
        report, generatedAt, from: period.from, to: period.to, summary: paymentSummary(payments),
        payments: payments.map(p => ({ ...p, issuedAt: p.issuedAt.toISOString() })),
      } as const;
    }
    case "events": {
      const period = readPeriod(request.from, request.to);
      const withIncome = granted.has("finance.read" satisfies Permission);
      return { report, generatedAt, from: period.from, to: period.to, withIncome, events: await loadEvents(ctx.db, period, withIncome) } as const;
    }
  }
}

export type StaffReportView = Awaited<ReturnType<typeof staffReport>>;

async function logExport(ctx: StaffContext, area: ActivityArea, report: StaffReport, summary: string) {
  await ctx.db.runTransaction(async tx => recordActivity(tx, ctx.db, ctx.actor, { area, action: "report.export", target: report, summary }));
}

const plural = (n: number, one: string, many: string) => `${n.toLocaleString("en-UG")} ${n === 1 ? one : many}`;

/**
 * A report as CSV for Excel. Downloads of personal or financial data are
 * recorded in the activity log with who did it and when.
 */
export async function staffReportCsv(token: string, report: StaffReport, request?: ReportRequest) {
  const access = await reportAccess(token, report);
  const { ctx } = access;
  const view = await buildReport(access, report, readRequest(request));
  const stamp = kampalaToday();
  switch (view.report) {
    case "members": {
      const rows = view.members.map(m => [m.globalId, m.name, memberStatuses[m.status], m.category, m.email, m.phone, m.organisation, m.paidThrough]);
      const which = view.status === "all" ? "all members" : memberStatuses[view.status].toLowerCase() + " members";
      await logExport(ctx, "members", report, `Downloaded the member list: ${which} (${plural(rows.length, "member", "members")})`);
      return { filename: `iia-members-${view.status}-${stamp}.csv`, csv: toCsv([[...memberColumns], ...rows]) };
    }
    case "expiring": {
      const rows = [...view.overdue.map(m => [m, true] as const), ...view.expiring.map(m => [m, false] as const)]
        .map(([m, overdue]) => [m.globalId, m.name, m.paidThrough, overdue, m.email, m.phone, m.organisation]);
      await logExport(ctx, "members", report, `Downloaded expiring memberships to ${view.until} (${plural(rows.length, "member", "members")})`);
      return { filename: `iia-expiring-${stamp}.csv`, csv: toCsv([[...expiringColumns], ...rows]) };
    }
    case "payments": {
      const rows = view.payments.map(p => [p.receiptNumber, sheetDateTime(new Date(p.issuedAt)), p.receivedFrom, p.invoiceNumber,
        incomeCategories[p.category], paymentMethods[p.method] ?? p.method, p.reference, p.amountUgx]);
      await logExport(ctx, "payments", report, `Downloaded payments received ${view.from} to ${view.to} (${plural(rows.length, "payment", "payments")})`);
      return { filename: `iia-payments-${view.from}-to-${view.to}.csv`, csv: toCsv([[...paymentColumns], ...rows]) };
    }
    case "events": {
      const head = [...eventColumns, ...(view.withIncome ? [eventIncomeColumn] : [])];
      const rows = view.events.map(e => [e.title, sheetDateTime(new Date(e.startsAt)), e.capacity, e.registered, e.checkedIn, e.paid, e.unpaid,
        ...(view.withIncome ? [e.receivedUgx] : [])]);
      return { filename: `iia-events-${view.from}-to-${view.to}.csv`, csv: toCsv([head, ...rows]) };
    }
  }
}
