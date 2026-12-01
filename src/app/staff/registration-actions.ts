"use server";

import { listRegistrations, registrationEvents } from "@/features/registrations/service";
import { attendeeListCsv, eventReport } from "@/features/reports/service";
import { result } from "@/lib/staff/result";

export async function getRegistrationEvents(token: string) {
  return result(registrationEvents(token));
}
export async function getRegistrations(token: string, slug: string, after?: string) {
  return result(listRegistrations(token, slug, after));
}
export async function getEventReport(token: string, slug: string) {
  return result(eventReport(token, slug));
}
export async function downloadAttendees(token: string, slug: string) {
  return result(attendeeListCsv(token, slug));
}
