import { WorkflowError } from "../../lib/staff/error.ts";

/**
 * Staff roles agreed in the requirements questionnaire (section 1).
 * Roles are what administrators assign; permissions are what the code checks.
 * Add a permission to a role here, never by checking role names in features.
 */
export const staffRoles = {
  administrator: { label: "System administrator", summary: "Staff accounts, access periods and settings" },
  management: { label: "Management / Council", summary: "Final approvals, publishing and activity review" },
  membershipOfficer: { label: "Membership officer", summary: "Applications and member records" },
  financeOfficer: { label: "Finance officer", summary: "Payments, invoices and finance reports" },
  eventsOfficer: { label: "Events officer", summary: "Create, publish and run events" },
  websiteEditor: { label: "Website editor", summary: "Prepare website content and event drafts" },
  checkInStaff: { label: "Check-in staff", summary: "Scan event tickets only" },
  businessDevelopment: { label: "Business development", summary: "Membership categories, fees and renewal rules" },
} as const;

export type StaffRole = keyof typeof staffRoles;

export const permissions = [
  "events.draft",
  "events.publish",
  "registrations.read",
  "payments.record",
  "payments.approve",
  "members.manage",
  "members.approve",
  "staff.manage",
  "activity.read",
  "checkin.scan",
  "checkin.manage",
  "finance.read",
] as const;

export type Permission = (typeof permissions)[number];

const rolePermissions: Record<StaffRole, readonly Permission[]> = {
  administrator: ["staff.manage", "activity.read"],
  management: ["events.draft", "events.publish", "registrations.read", "payments.approve", "activity.read", "finance.read", "members.approve"],
  membershipOfficer: ["members.manage"],
  financeOfficer: ["registrations.read", "payments.record", "finance.read"],
  eventsOfficer: ["events.draft", "events.publish", "registrations.read", "checkin.scan", "checkin.manage"],
  websiteEditor: ["events.draft"],
  checkInStaff: ["checkin.scan"],
  businessDevelopment: [],
};

export interface Actor { uid: string; email: string | null }

export interface RoleGrant {
  /** End of the access period, or null for access with no end date. */
  expiresAt: Date | null;
  grantedAt: Date | null;
  grantedBy: Actor | null;
}

export interface StaffRecord {
  email: string | null;
  roles: Partial<Record<StaffRole, RoleGrant>>;
}

export function isStaffRole(value: unknown): value is StaffRole {
  return typeof value === "string" && Object.hasOwn(staffRoles, value);
}

export function isActive(grant: RoleGrant | undefined, now: Date): grant is RoleGrant {
  return Boolean(grant) && (grant!.expiresAt === null || grant!.expiresAt > now);
}

export function activeRoles(record: StaffRecord | null, now: Date): StaffRole[] {
  if (!record) return [];
  return (Object.keys(record.roles) as StaffRole[]).filter(role => isStaffRole(role) && isActive(record.roles[role], now));
}

export function permissionsOf(record: StaffRecord | null, now: Date): Set<Permission> {
  return new Set(activeRoles(record, now).flatMap(role => rolePermissions[role]));
}

export function requirePermission(record: StaffRecord | null, permission: Permission, now: Date, message: string) {
  if (!permissionsOf(record, now).has(permission)) throw new WorkflowError(message);
}

/** Longest single access period an administrator may grant (about one membership year). */
export const maxAccessDays = 366;

/**
 * Checks a grant before it is written. A temporary administrator (delegated
 * access) cannot hand out the administrator role or access that outlasts
 * their own period, so delegation can never be used to make itself permanent.
 */
export function checkGrant(actor: StaffRecord | null, role: unknown, expiresAt: Date | null, now: Date): StaffRole {
  requirePermission(actor, "staff.manage", now, "Administrator access is required to manage staff.");
  if (!isStaffRole(role)) throw new WorkflowError("Choose a recognised staff role.");
  if (expiresAt !== null) {
    if (!Number.isFinite(expiresAt.valueOf()) || expiresAt <= now) throw new WorkflowError("Choose an access end date in the future.");
    if (expiresAt.valueOf() - now.valueOf() > maxAccessDays * 86_400_000) {
      throw new WorkflowError(`Temporary access can last up to ${maxAccessDays} days.`);
    }
  }
  const own = actor!.roles.administrator!;
  if (own.expiresAt !== null) {
    if (role === "administrator") throw new WorkflowError("Only a permanent administrator can grant administrator access.");
    if (expiresAt === null || expiresAt > own.expiresAt) {
      throw new WorkflowError("Delegated administrators can grant access only until their own access ends.");
    }
  }
  return role;
}

/** Checks a revocation against the staff list so the system always keeps a permanent administrator. */
export function checkRevoke(actorUid: string, actor: StaffRecord | null, targetUid: string, role: unknown,
  staff: Map<string, StaffRecord>, now: Date): StaffRole {
  requirePermission(actor, "staff.manage", now, "Administrator access is required to manage staff.");
  if (!isStaffRole(role)) throw new WorkflowError("Choose a recognised staff role.");
  const target = staff.get(targetUid);
  if (!target?.roles[role]) throw new WorkflowError("This access has already been removed.");
  if (role === "administrator") {
    if (targetUid === actorUid) throw new WorkflowError("You cannot remove your own administrator access.");
    if (actor!.roles.administrator!.expiresAt !== null) {
      throw new WorkflowError("Only a permanent administrator can remove administrator access.");
    }
    requireOtherPermanentAdministrator(staff, targetUid);
  }
  return role;
}

/**
 * Throws when `targetUid` is the only permanent administrator, because removing
 * or time-limiting their access would leave nobody able to manage staff.
 */
export function requireOtherPermanentAdministrator(staff: Map<string, StaffRecord>, targetUid: string) {
  if (staff.get(targetUid)?.roles.administrator?.expiresAt !== null) return;
  const others = [...staff].some(([uid, record]) => uid !== targetUid && record.roles.administrator?.expiresAt === null);
  if (!others) throw new WorkflowError("Keep at least one permanent administrator.");
}

/** Converts a Kampala calendar date (YYYY-MM-DD) to the last second of that day. */
export function endOfKampalaDay(date: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new WorkflowError("Enter the access end date.");
  const instant = new Date(`${date}T23:59:59+03:00`);
  if (!Number.isFinite(instant.valueOf()) || new Date(date + "T00:00:00Z").toISOString().slice(0, 10) !== date) {
    throw new WorkflowError("Enter a valid access end date.");
  }
  return instant;
}

export function validateEmail(value: unknown): string {
  const email = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new WorkflowError("Enter the staff member's email address.");
  return email;
}
