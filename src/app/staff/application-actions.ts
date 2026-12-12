"use server";

import {
  applicationDetail, applicationDocument, approveApplication, globalExportCsv, listApplications, recommendApplication,
  rejectApplication, returnApplication, saveReview, sendBackToReview,
} from "@/features/applications/review-service";
import { result } from "@/lib/staff/result";

export async function getApplications(token: string, queue: string) {
  return result(listApplications(token, queue));
}
export async function getApplication(token: string, id: string) {
  return result(applicationDetail(token, id));
}
export async function getApplicationDocument(token: string, id: string, kind: string) {
  return result(applicationDocument(token, id, kind));
}
export async function saveApplicationReview(token: string, id: string, checks: unknown, note: string) {
  return result(saveReview(token, id, checks, note));
}
export async function returnToApplicant(token: string, id: string, message: string) {
  return result(returnApplication(token, id, message));
}
export async function recommend(token: string, id: string, checks: unknown, note: string) {
  return result(recommendApplication(token, id, checks, note));
}
export async function sendBack(token: string, id: string, reason: string) {
  return result(sendBackToReview(token, id, reason));
}
export async function approve(token: string, id: string) {
  return result(approveApplication(token, id));
}
export async function reject(token: string, id: string, reason: string) {
  return result(rejectApplication(token, id, reason));
}
export async function downloadGlobalExport(token: string, includeSent: boolean) {
  return result(globalExportCsv(token, includeSent));
}
