import "server-only";
import { Timestamp, type DocumentSnapshot } from "firebase-admin/firestore";
import { isStaffRole, type Actor, type RoleGrant, type StaffRecord, type StaffRole } from "./model.ts";

function toDate(value: unknown): Date | null {
  return value instanceof Timestamp ? value.toDate() : null;
}

/** Reads a `staffAccess/{uid}` document. Unknown roles and malformed grants are ignored. */
export function readStaffRecord(snapshot: DocumentSnapshot): StaffRecord | null {
  if (!snapshot.exists) return null;
  const roles: Partial<Record<StaffRole, RoleGrant>> = {};
  const stored = snapshot.get("roles");
  if (stored && typeof stored === "object") {
    for (const [role, grant] of Object.entries(stored as Record<string, Record<string, unknown>>)) {
      if (!isStaffRole(role) || !grant || typeof grant !== "object") continue;
      if (grant.expiresAt !== null && !(grant.expiresAt instanceof Timestamp)) continue;
      roles[role] = {
        expiresAt: toDate(grant.expiresAt),
        grantedAt: toDate(grant.grantedAt),
        grantedBy: (grant.grantedBy as Actor | undefined) ?? null,
      };
    }
  }
  const email = snapshot.get("email");
  return { email: typeof email === "string" ? email : null, roles };
}
