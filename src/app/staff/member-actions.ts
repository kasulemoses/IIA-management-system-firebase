"use server";

import { result } from "@/lib/staff/result";
import { confirmMembers, previewMembers, recentImports } from "@/features/members/import-service";
import { searchRegister } from "@/features/members/register-service";
import {
  approveCorrection, dismissException, listExceptions, proposeCorrection, rejectCorrection,
} from "@/features/members/review-service";
import type { MemberFields, Source } from "@/features/members/model";
import { approveProfileRequest, listProfileRequests, rejectProfileRequest } from "@/features/portal/profile-service";
import { renewalOverview, runRenewalsNow } from "@/features/subscriptions/renewal-run";
import { recentLetters, withdrawLetter } from "@/features/letters/service";

export async function previewImport(token: string, source: Source, csv: string) {
  return result(previewMembers(token, source, csv));
}
export async function confirmImport(token: string, source: Source, csv: string, previewId: string, rows: number[]) {
  return result(confirmMembers(token, source, csv, previewId, rows));
}
export async function memberPage(token: string, query?: string, after?: string) {
  return result(searchRegister(token, query, after));
}
export async function importHistory(token: string) {
  return result(recentImports(token));
}
export async function getExceptions(token: string) {
  return result(listExceptions(token));
}
export async function proposeFix(token: string, id: string, fields: MemberFields) {
  return result(proposeCorrection(token, id, fields));
}
export async function dismissRow(token: string, id: string, reason: string) {
  return result(dismissException(token, id, reason));
}
export async function approveFix(token: string, id: string) {
  return result(approveCorrection(token, id));
}
export async function rejectFix(token: string, id: string, reason: string) {
  return result(rejectCorrection(token, id, reason));
}
export async function getProfileRequests(token: string) {
  return result(listProfileRequests(token));
}
export async function approveProfile(token: string, memberId: string) {
  return result(approveProfileRequest(token, memberId));
}
export async function rejectProfile(token: string, memberId: string, reason: string) {
  return result(rejectProfileRequest(token, memberId, reason));
}
export async function getRenewals(token: string) {
  return result(renewalOverview(token));
}
export async function runRenewalsToday(token: string) {
  return result(runRenewalsNow(token));
}
export async function getLetters(token: string) {
  return result(recentLetters(token));
}
export async function withdrawGoodStanding(token: string, letterNumber: string, reason: string) {
  return result(withdrawLetter(token, letterNumber, reason));
}
