"use server";

import { grantAccess, listActivity, listStaff, myAccess, revokeAccess, type GrantRequest } from "@/features/access/service";
import type { StaffRole } from "@/features/access/model";
import { result } from "@/lib/staff/result";

export async function getMyAccess(token: string) {
  return result(myAccess(token));
}
export async function getStaff(token: string) {
  return result(listStaff(token));
}
export async function giveAccess(token: string, request: GrantRequest) {
  return result(grantAccess(token, request));
}
export async function removeAccess(token: string, uid: string, role: StaffRole) {
  return result(revokeAccess(token, uid, role));
}
export async function getActivity(token: string, before?: string) {
  return result(listActivity(token, before));
}
