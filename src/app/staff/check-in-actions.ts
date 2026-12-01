"use server";

import { checkIn, checkInCounts, checkInEvents, findAttendees, undoCheckIn, type CheckInRequest } from "@/features/check-in/service";
import { result } from "@/lib/staff/result";

export async function getCheckInEvents(token: string) {
  return result(checkInEvents(token));
}
export async function getCheckInCounts(token: string, slug: string) {
  return result(checkInCounts(token, slug));
}
export async function searchAttendees(token: string, slug: string, query: string) {
  return result(findAttendees(token, slug, query));
}
export async function admit(token: string, request: CheckInRequest) {
  return result(checkIn(token, request));
}
export async function undoAdmit(token: string, slug: string, registrationId: string) {
  return result(undoCheckIn(token, slug, registrationId));
}
