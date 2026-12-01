"use server";

import { listDrafts, openDraft, changeDraft } from "@/features/staff-events/service";
import type { DraftCommand } from "@/features/staff-events/model";

import { result } from "@/lib/staff/result";

export async function getEvents(token: string, after?: string) {
  return result(listDrafts(token, after));
}
export async function getEvent(token: string, slug: string) {
  return result(openDraft(token, slug));
}
export async function updateEvent(token: string, command: DraftCommand) {
  return result(changeDraft(token, command));
}
