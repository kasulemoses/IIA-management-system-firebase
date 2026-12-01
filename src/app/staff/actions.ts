"use server";

import { listDrafts, openDraft, changeDraft } from "@/features/staff-events/service";
import { WorkflowError, type DraftCommand } from "@/features/staff-events/model";

async function result<T>(work: Promise<T>) {
  try {
    return { ok: true as const, value: await work };
  } catch (error) {
    if (error instanceof WorkflowError) return { ok: false as const, message: error.message };
    console.error("Staff events request failed", (error as { code?: string })?.code ?? "unexpected");
    return { ok: false as const, message: "Event management is temporarily unavailable. Please try again." };
  }
}

export async function getEvents(token: string, after?: string) {
  return result(listDrafts(token, after));
}
export async function getEvent(token: string, slug: string) {
  return result(openDraft(token, slug));
}
export async function updateEvent(token: string, command: DraftCommand) {
  return result(changeDraft(token, command));
}
