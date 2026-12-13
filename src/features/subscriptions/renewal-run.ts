import "server-only";
import { FieldValue, Timestamp, getFirestore, type DocumentReference, type Firestore, type Query } from "firebase-admin/firestore";
import { adminApp } from "../../lib/firebase/admin.ts";
import { kampalaToday } from "../../lib/format/dates.ts";
import { queueMail } from "../../lib/mail/outbox.ts";
import { siteUrl } from "../../lib/site-url.ts";
import { recordActivity } from "../../lib/staff/activity.ts";
import { staffContext } from "../../lib/staff/context.ts";
import { WorkflowError } from "../../lib/staff/error.ts";
import { permissionsOf, type Actor } from "../access/model.ts";
import { readStaffRecord } from "../access/store.ts";
import type { MemberStatus } from "../members/model.ts";
import {
  dueReminder, graceEnds, membershipYear, reminderEmail, reminderStages, renewalSeason, shouldExpire,
  type ReminderStage,
} from "./model.ts";

/** Upper bound on members read per run; the register holds about 1,000. */
const maxRead = 5_000;
/** Member transactions run this many at a time. */
const concurrency = 20;
export const systemActor: Actor = { uid: "system:renewals", email: null };

async function inPool<T>(items: T[], work: (item: T) => Promise<boolean>): Promise<number> {
  let next = 0, done = 0;
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (next < items.length) if (await work(items[next++])) done++;
  }));
  return done;
}

const standingOf = (get: (key: string) => unknown) => ({
  status: get("status") as MemberStatus, paidThrough: (get("paidThrough") as string | null) || null,
});

/** Marks one member expired if their grace has run out, re-checked inside the transaction. */
async function expireMember(db: Firestore, ref: DocumentReference, today: string, actor: Actor): Promise<boolean> {
  return db.runTransaction(async tx => {
    const member = await tx.get(ref);
    if (!member.exists || !shouldExpire(standingOf(k => member.get(k)), today)) return false;
    const paidThrough = String(member.get("paidThrough"));
    tx.update(ref, { status: "expired", expiredAt: FieldValue.serverTimestamp(), expiredBy: actor, updatedAt: FieldValue.serverTimestamp() });
    const email = member.get("email") as string | null;
    if (email) {
      queueMail(tx, db, {
        to: email, category: "renewal.expired", subject: "Your IIA Uganda membership has expired",
        text: [
          `Dear ${member.get("name") || "member"},`, "",
          `Your IIA Uganda membership was paid through ${paidThrough} and the grace period ended on ${graceEnds(paidThrough)}, so it has now expired.`,
          `You can renew at any time from the member portal at ${siteUrl()}/portal. Member prices and good-standing letters are available again once it is renewed.`,
          "", "IIA Uganda",
        ].join("\n"),
      });
    }
    return true;
  });
}

/** Sends the reminder due today to one member, at most once per stage. */
async function remindMember(db: Firestore, ref: DocumentReference, today: string, yearStart: number): Promise<boolean> {
  const logRef = db.doc(`renewalReminders/${ref.id}-${yearStart}`);
  return db.runTransaction(async tx => {
    const [member, log] = await Promise.all([tx.get(ref), tx.get(logRef)]);
    const email = member.get("email") as string | null;
    // Still owed: active and paid only through the end of the previous year.
    if (!member.exists || !email || member.get("status") !== "active" || member.get("paidThrough") !== `${yearStart}-05-31`) return false;
    const sent = Object.keys((log.get("stages") ?? {}) as Record<string, unknown>);
    const stage = dueReminder(today, yearStart, sent);
    if (!stage) return false;
    const upTo = reminderStages.findIndex(s => s.id === stage);
    const stamp = Timestamp.now();
    tx.set(logRef, {
      memberId: ref.id, yearStart,
      stages: Object.fromEntries(reminderStages.slice(0, upTo + 1).filter(s => !sent.includes(s.id)).map(s => [s.id, stamp])),
    }, { merge: true });
    const message = reminderEmail(stage as ReminderStage, String(member.get("name") ?? ""), yearStart, `${siteUrl()}/portal`);
    queueMail(tx, db, { to: email, category: `renewal.reminder.${stage}`, ...message });
    return true;
  });
}

export interface RenewalRunResult { date: string; season: string | null; reminded: number; expired: number }

/**
 * The daily renewal run: expires members whose grace has ended, then sends
 * any reminder that has come due. Safe to run more than once a day.
 */
export async function runRenewals(now = new Date(), actor: Actor = systemActor): Promise<RenewalRunResult> {
  const db = getFirestore(adminApp());
  const today = kampalaToday(now);
  const members = db.collection("members");

  const lapsed = await members.where("paidThrough", "<", today).select("status", "paidThrough").limit(maxRead).get();
  const toExpire = lapsed.docs.filter(doc => shouldExpire(standingOf(k => doc.get(k)), today)).map(doc => doc.ref);
  const expired = await inPool(toExpire, ref => expireMember(db, ref, today, actor));

  const season = renewalSeason(today);
  let reminded = 0;
  if (season !== null) {
    const owing = await members.where("paidThrough", "==", `${season}-05-31`).select("status").limit(maxRead).get();
    const active = owing.docs.filter(doc => doc.get("status") === "active").map(doc => doc.ref);
    reminded = await inPool(active, ref => remindMember(db, ref, today, season));
  }

  const result: RenewalRunResult = { date: today, season: season === null ? null : membershipYear(`${season}-06-01`).label, reminded, expired };
  await db.runTransaction(async tx => {
    tx.set(db.doc("renewalRuns/latest"), { ...result, at: FieldValue.serverTimestamp(), by: actor });
    if (reminded || expired) {
      recordActivity(tx, db, actor, {
        area: "members", action: "renewals.run", target: today,
        summary: `Renewal run: ${reminded} ${reminded === 1 ? "reminder" : "reminders"} sent, ${expired} ${expired === 1 ? "membership" : "memberships"} expired`,
      });
    }
  });
  return result;
}

/** The renewal year staff are collecting: the coming year from April, otherwise the current one. */
function collectingYear(today: string) {
  const current = membershipYear(today);
  const month = Number(today.slice(5, 7));
  return month >= 4 && month <= 5 ? current.start + 1 : current.start;
}

/** Renewal progress for the Members workspace. */
export async function renewalOverview(token: string) {
  const ctx = await staffContext(token);
  const granted = permissionsOf(readStaffRecord(await ctx.access.get()), new Date());
  if (!granted.has("members.manage") && !granted.has("members.approve")) throw new WorkflowError("Your account cannot view renewals.");
  const today = kampalaToday();
  const yearStart = collectingYear(today);
  const year = membershipYear(`${yearStart}-06-01`);
  const members = ctx.db.collection("members");
  const count = async (q: Query) => (await q.count().get()).data().count;
  const [paid, owing, expired, latest] = await Promise.all([
    count(members.where("paidThrough", ">=", year.to)),
    count(members.where("status", "==", "active").where("paidThrough", "==", `${yearStart}-05-31`)),
    count(members.where("status", "==", "expired")),
    ctx.db.doc("renewalRuns/latest").get(),
  ]);
  const at = latest.get("at");
  return {
    year: year.label, today, graceEnds: graceEnds(`${yearStart}-05-31`), paid, owing, expired,
    /** Outside April to August the season is closed; the next one opens on 1 April. */
    nextOpens: renewalSeason(today) === null ? `${Number(today.slice(0, 4)) + (Number(today.slice(5, 7)) >= 9 ? 1 : 0)}-04-01` : null,
    canRun: granted.has("members.manage"),
    lastRun: latest.exists ? {
      at: at instanceof Timestamp ? at.toDate().toISOString() : null,
      reminded: Number(latest.get("reminded")), expired: Number(latest.get("expired")),
      by: (latest.get("by.email") as string | null) ?? "Daily schedule",
    } : null,
  };
}

/** Runs the renewal run straight away, for the Membership office. */
export async function runRenewalsNow(token: string) {
  const ctx = await staffContext(token);
  const granted = permissionsOf(readStaffRecord(await ctx.access.get()), new Date());
  if (!granted.has("members.manage")) throw new WorkflowError("Only the Membership office can run renewals.");
  return runRenewals(new Date(), ctx.actor);
}
