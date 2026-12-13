import "server-only";
import { Timestamp, type Firestore, type Query } from "firebase-admin/firestore";
import { staffContext } from "../../lib/staff/context.ts";
import { WorkflowError } from "../../lib/staff/error.ts";
import { kampalaToday } from "../../lib/format/dates.ts";
import { permissionsOf, type Permission } from "../access/model.ts";
import { readStaffRecord } from "../access/store.ts";
import { parsePublicEvent } from "../events/public-event-record.ts";
import { memberStatuses, type MemberStatus } from "../members/model.ts";
import {
  addDays, expiringWindowDays, incomePeriods, placesLeft, summariseIncome, visibleSections,
  type IncomeDay, type IncomeSummary, type MemberCounts,
} from "./model.ts";

const adminDate = (value: unknown) => value instanceof Timestamp ? value.toDate() : null;
const count = async (query: Query) => (await query.count().get()).data().count;
/**
 * Upper bound on member records read for "expiring soon". With a June–May year most
 * members share one paid-through date, so near the end of May this reads the whole
 * active register (about 800 today). Status and date together would need a composite index.
 */
const maxExpiringRead = 5_000;
/** Upcoming events listed on the overview. */
const eventsShown = 8;
/** Recent activity entries listed on the overview. */
const activityShown = 8;

async function memberSection(db: Firestore, granted: ReadonlySet<Permission>, today: string) {
  const members = db.collection("members");
  const statuses = Object.keys(memberStatuses) as MemberStatus[];
  const until = addDays(today, expiringWindowDays);
  const applications = db.collection("applications");
  const [counts, expiring, toReview, toApprove, profileChanges, applicationsToReview, applicationsToDecide, applicationsReturned] = await Promise.all([
    Promise.all(statuses.map(status => count(members.where("status", "==", status)))),
    members.where("paidThrough", ">=", today).where("paidThrough", "<=", until).select("status").limit(maxExpiringRead).get(),
    granted.has("members.manage") ? count(db.collection("memberExceptions").where("state", "==", "open")) : null,
    granted.has("members.approve") ? count(db.collection("memberExceptions").where("state", "==", "pendingApproval")) : null,
    granted.has("members.manage") ? count(db.collection("profileRequests").where("state", "==", "pendingReview")) : null,
    granted.has("members.manage") ? count(applications.where("state", "==", "submitted")) : null,
    granted.has("members.approve") ? count(applications.where("state", "==", "recommended")) : null,
    count(applications.where("state", "==", "returned")),
  ]);
  const byStatus = Object.fromEntries(statuses.map((status, i) => [status, counts[i]])) as MemberCounts;
  return {
    byStatus,
    total: counts.reduce((sum, n) => sum + n, 0),
    expiringSoon: expiring.docs.filter(doc => doc.get("status") === "active").length,
    expiringUntil: until,
    toReview, toApprove, profileChanges,
    applications: { toReview: applicationsToReview, toDecide: applicationsToDecide, returned: applicationsReturned },
  };
}

async function paymentSection(db: Firestore) {
  const pending = await db.collection("payments").where("status", "==", "pending").select("flags").limit(500).get();
  return {
    awaitingApproval: pending.size,
    flagged: pending.docs.filter(doc => (doc.get("flags") as unknown[] | undefined)?.length).length,
  };
}

async function incomeSection(db: Firestore, today: string): Promise<IncomeSummary> {
  const { yearStart } = incomePeriods(today);
  const days = await db.collection("incomeDays").where("date", ">=", yearStart).where("date", "<=", today).limit(400).get();
  return summariseIncome(days.docs.map(doc => ({
    date: String(doc.get("date")),
    totalUgx: Number(doc.get("totalUgx") ?? 0),
    count: Number(doc.get("count") ?? 0),
    byCategory: doc.get("byCategory") ?? {},
    byMethod: doc.get("byMethod") ?? {},
  }) satisfies IncomeDay), today);
}

async function eventSection(db: Firestore, now: Date) {
  const page = await db.collection("publicEvents").where("endsAt", ">=", Timestamp.fromDate(now))
    .orderBy("endsAt").limit(eventsShown).get();
  const events = page.docs.map(doc => parsePublicEvent(doc.id, doc.data(), adminDate))
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
  const stats = events.length ? await db.getAll(...events.map(e => db.doc(`eventRegistrations/${e.slug}`))) : [];
  return events.map((event, i) => {
    const registered = Number(stats[i].get("registered") ?? 0);
    return {
      slug: event.slug, title: event.title, startsAt: event.startsAt.toISOString(), endsAt: event.endsAt.toISOString(),
      registered, capacity: event.capacity, placesLeft: placesLeft({ registered, capacity: event.capacity }),
    };
  });
}

async function activitySection(db: Firestore) {
  const page = await db.collection("activityLog").orderBy("at", "desc").limit(activityShown).get();
  return page.docs.map(doc => ({
    id: doc.id,
    area: String(doc.get("area")),
    summary: String(doc.get("summary")),
    actor: String(doc.get("actor.email") ?? doc.get("actor.uid")),
    at: (adminDate(doc.get("at")) ?? new Date()).toISOString(),
  }));
}

/**
 * The staff overview (questionnaire §11). Each section is read only when the
 * person may see it, so nobody receives figures their role does not allow.
 */
export async function staffOverview(token: string) {
  const ctx = await staffContext(token);
  const now = new Date();
  const granted = permissionsOf(readStaffRecord(await ctx.access.get()), now);
  const sections = visibleSections(granted);
  if (!sections.size) throw new WorkflowError("Your account has no overview to show.");
  const today = kampalaToday(now);
  const [members, payments, income, events, activity] = await Promise.all([
    sections.has("members") ? memberSection(ctx.db, granted, today) : null,
    sections.has("payments") ? paymentSection(ctx.db) : null,
    sections.has("income") ? incomeSection(ctx.db, today) : null,
    sections.has("events") ? eventSection(ctx.db, now) : null,
    sections.has("activity") ? activitySection(ctx.db) : null,
  ]);
  return { generatedAt: now.toISOString(), today, members, payments, income, events, activity };
}

export type StaffOverview = Awaited<ReturnType<typeof staffOverview>>;
