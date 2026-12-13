"use server";

import { listRegistrations, registrationEvents } from "@/features/registrations/service";
import { result } from "@/lib/staff/result";

export async function getRegistrationEvents(token: string) {
  return result(registrationEvents(token));
}
export async function getRegistrations(token: string, slug: string, after?: string) {
  return result(listRegistrations(token, slug, after));
}
