"use server";

import { staffOverview } from "@/features/dashboard/service";
import { result } from "@/lib/staff/result";

export async function getOverview(token: string) {
  return result(staffOverview(token));
}
