import "server-only";
import { getAuth, type UserRecord } from "firebase-admin/auth";
import { FieldValue, Timestamp, type Timestamp as StoredTimestamp } from "firebase-admin/firestore";
import { recordActivity, type ActivityArea } from "../../lib/staff/activity.ts";
import { staffContext, type StaffContext } from "../../lib/staff/context.ts";
import { WorkflowError } from "../../lib/staff/error.ts";
import { formatKampalaDate } from "../../lib/format/dates.ts";
import {
  activeRoles, checkGrant, checkRevoke, endOfKampalaDay, permissionsOf, requireOtherPermanentAdministrator, requirePermission,
  staffRoles, validateEmail, type Permission, type StaffRecord, type StaffRole,
} from "./model.ts";
import { readStaffRecord } from "./store.ts";

/** Upper bound on staff records loaded at once; IIA Uganda expects a handful of staff users. */
const staffLimit = 200;
const activityPage = 25;

export interface StaffSummary {
  uid: string;
  email: string | null;
  roles: { role: StaffRole; expiresAt: string | null; active: boolean; grantedBy: string | null }[];
}

export interface ActivityEntry {
  id: string;
  area: ActivityArea;
  action: string;
  target: string;
  summary: string;
  actor: string;
  at: string;
}

/** The signed-in staff member's own access, used to decide which workspaces to show. */
export async function myAccess(token: string) {
  const { access } = await staffContext(token);
  const now = new Date();
  const record = readStaffRecord(await access.get());
  return {
    roles: activeRoles(record, now).map(role => ({ role, expiresAt: record!.roles[role]!.expiresAt?.toISOString() ?? null })),
    permissions: [...permissionsOf(record, now)] as Permission[],
  };
}

async function requireAdministrator(ctx: StaffContext) {
  requirePermission(readStaffRecord(await ctx.access.get()), "staff.manage", new Date(),
    "Administrator access is required to manage staff.");
}

function summarise(uid: string, record: StaffRecord, now: Date): StaffSummary {
  return {
    uid,
    email: record.email,
    roles: (Object.keys(record.roles) as StaffRole[]).map(role => {
      const grant = record.roles[role]!;
      return {
        role, expiresAt: grant.expiresAt?.toISOString() ?? null,
        active: grant.expiresAt === null || grant.expiresAt > now,
        grantedBy: grant.grantedBy?.email ?? grant.grantedBy?.uid ?? null,
      };
    }),
  };
}

export async function listStaff(token: string): Promise<StaffSummary[]> {
  const ctx = await staffContext(token);
  await requireAdministrator(ctx);
  const now = new Date();
  const snapshot = await ctx.db.collection("staffAccess").limit(staffLimit).get();
  return snapshot.docs
    .map(doc => summarise(doc.id, readStaffRecord(doc)!, now))
    .filter(staff => staff.roles.length > 0)
    .sort((a, b) => (a.email ?? a.uid).localeCompare(b.email ?? b.uid));
}

export interface GrantRequest {
  email: string;
  role: StaffRole;
  /** Kampala calendar date (YYYY-MM-DD) on which access ends, or null for no end date. */
  until: string | null;
}

/**
 * Gives a named staff account a role. A new account is created without a
 * password; the returned one-time link lets the person set their own.
 */
export async function grantAccess(token: string, request: GrantRequest) {
  const ctx = await staffContext(token);
  await requireAdministrator(ctx);
  const email = validateEmail(request?.email);
  const expiresAt = request?.until ? endOfKampalaDay(request.until) : null;
  checkGrant(readStaffRecord(await ctx.access.get()), request?.role, expiresAt, new Date());

  const auth = getAuth(ctx.app);
  let user: UserRecord;
  let created = false;
  try {
    user = await auth.getUserByEmail(email);
  } catch (error) {
    if ((error as { code?: string }).code !== "auth/user-not-found") throw error;
    user = await auth.createUser({ email, emailVerified: false });
    created = true;
  }

  const target = ctx.db.collection("staffAccess").doc(user.uid);
  const role = await ctx.db.runTransaction(async tx => {
    const now = new Date();
    const actorRecord = readStaffRecord(await tx.get(ctx.access));
    const role = checkGrant(actorRecord, request.role, expiresAt, now);
    if (role === "administrator" && expiresAt) {
      const all = await tx.get(ctx.db.collection("staffAccess").limit(staffLimit));
      requireOtherPermanentAdministrator(new Map(all.docs.map(doc => [doc.id, readStaffRecord(doc)!])), user.uid);
    }
    tx.set(target, {
      email,
      roles: {
        [role]: {
          expiresAt: expiresAt ? Timestamp.fromDate(expiresAt) : null,
          grantedAt: FieldValue.serverTimestamp(),
          grantedBy: ctx.actor,
        },
      },
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    recordActivity(tx, ctx.db, ctx.actor, {
      area: "staff", action: "staff.grant", target: user.uid,
      summary: `Gave ${email} ${staffRoles[role].label} access ${expiresAt ? "until " + formatKampalaDate(expiresAt) : "with no end date"}`,
    });
    return role;
  });

  const setupLink = created ? await auth.generatePasswordResetLink(email) : null;
  return { uid: user.uid, email, role, created, setupLink };
}

export async function revokeAccess(token: string, uid: string, role: StaffRole) {
  const ctx = await staffContext(token);
  await requireAdministrator(ctx);
  if (typeof uid !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(uid)) throw new WorkflowError("Choose a staff member.");
  const collection = ctx.db.collection("staffAccess");
  await ctx.db.runTransaction(async tx => {
    const now = new Date();
    const all = await tx.get(collection.limit(staffLimit));
    const staff = new Map(all.docs.map(doc => [doc.id, readStaffRecord(doc)!]));
    const actorRecord = readStaffRecord(await tx.get(ctx.access));
    const checked = checkRevoke(ctx.actor.uid, actorRecord, uid, role, staff, now);
    tx.update(collection.doc(uid), {
      [`roles.${checked}`]: FieldValue.delete(),
      updatedAt: FieldValue.serverTimestamp(),
    });
    recordActivity(tx, ctx.db, ctx.actor, {
      area: "staff", action: "staff.revoke", target: uid,
      summary: `Removed ${staffRoles[checked].label} access from ${staff.get(uid)?.email ?? uid}`,
    });
  });
  // End existing sessions so the change applies immediately rather than at token refresh.
  await getAuth(ctx.app).revokeRefreshTokens(uid);
}

export async function listActivity(token: string, before?: string) {
  const ctx = await staffContext(token);
  requirePermission(readStaffRecord(await ctx.access.get()), "activity.read", new Date(),
    "Your account cannot view staff activity.");
  let query = ctx.db.collection("activityLog").orderBy("at", "desc").limit(activityPage + 1);
  if (before) {
    if (!/^[A-Za-z0-9]{1,64}$/.test(before)) throw new WorkflowError("Invalid activity page.");
    const cursor = await ctx.db.collection("activityLog").doc(before).get();
    if (!cursor.exists) throw new WorkflowError("Invalid activity page.");
    query = query.startAfter(cursor);
  }
  const snapshot = await query.get();
  const items: ActivityEntry[] = snapshot.docs.slice(0, activityPage).map(doc => ({
    id: doc.id,
    area: doc.get("area"),
    action: String(doc.get("action")),
    target: String(doc.get("target")),
    summary: String(doc.get("summary")),
    actor: String(doc.get("actor.email") ?? doc.get("actor.uid")),
    at: ((doc.get("at") as StoredTimestamp | null)?.toDate() ?? new Date()).toISOString(),
  }));
  return { items, next: snapshot.size > activityPage ? items.at(-1)!.id : null };
}
