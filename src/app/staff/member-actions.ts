"use server";

import { result } from "@/lib/staff/result";
import { confirmMembers, previewMembers, readRegister, recentImports } from "@/features/members/import-service";
import type { Source } from "@/features/members/model";

export async function previewImport(token: string, source: Source, csv: string) {
  return result(previewMembers(token, source, csv));
}
export async function confirmImport(token: string, source: Source, csv: string, previewId: string, rows: number[]) {
  return result(confirmMembers(token, source, csv, previewId, rows));
}
export async function memberPage(token: string, after?: string, globalId?: string) {
  return result(readRegister(token, after, globalId));
}
export async function importHistory(token: string) {
  return result(recentImports(token));
}
