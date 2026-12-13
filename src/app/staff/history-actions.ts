"use server";

import { importHistoryChunk, previewHistory, recentHistoryImports } from "@/features/history/service";
import type { HistoryKind } from "@/features/history/model";
import { result } from "@/lib/staff/result";

export async function previewHistoryFile(token: string, kind: HistoryKind, csv: string) {
  return result(previewHistory(token, kind, csv));
}
export async function importHistoryFile(token: string, kind: HistoryKind, csv: string, previewId: string) {
  return result(importHistoryChunk(token, kind, csv, previewId));
}
export async function historyImports(token: string, kind: HistoryKind) {
  return result(recentHistoryImports(token, kind));
}
