"use server";

import { availableReports, staffReport, staffReportCsv, type ReportRequest } from "@/features/staff-reports/service";
import type { StaffReport } from "@/features/staff-reports/model";
import { result } from "@/lib/staff/result";

export async function getReports(token: string) {
  return result(availableReports(token));
}
export async function getStaffReport(token: string, report: StaffReport, request: ReportRequest) {
  return result(staffReport(token, report, request));
}
export async function downloadStaffReport(token: string, report: StaffReport, request: ReportRequest) {
  return result(staffReportCsv(token, report, request));
}
