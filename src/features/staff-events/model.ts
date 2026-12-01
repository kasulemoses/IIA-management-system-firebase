import { WorkflowError } from "../../lib/staff/error.ts";

export type EventRole = "editor" | "publisher";
export type Operation = "save" | "publish" | "withdraw";

export interface EventFields {
  title: string;
  venue: string;
  description: string;
  /** Local Kampala date and time, in YYYY-MM-DDTHH:mm format. */
  startLocal: string;
}

export interface EventDraft extends EventFields {
  slug: string;
  version: number;
  publishedVersion: number | null;
}

export interface AuditEntry {
  version: number;
  operation: Operation;
  actor: string;
  at: string;
}

export interface DraftCommand {
  operation: Operation;
  slug: string;
  expectedVersion: number;
  fields?: EventFields;
}

export { WorkflowError };

export function requireRole(role: unknown, operation: Operation): EventRole {
  if (role !== "editor" && role !== "publisher") {
    throw new WorkflowError("Your account has no access to event management.");
  }
  if (operation !== "save" && role !== "publisher") {
    throw new WorkflowError("Publishing permission is required for this action.");
  }
  return role;
}

export function validateSlug(value: unknown): string {
  if (typeof value !== "string" || value.length > 100 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value)) {
    throw new WorkflowError("Use a link of up to 100 lowercase letters, digits and single hyphens.");
  }
  return value;
}

function textField(value: unknown, label: string, maxLength: number): string {
  if (typeof value !== "string" || !value.trim() || value.trim().length > maxLength) {
    throw new WorkflowError(`Enter ${label} (up to ${maxLength} characters).`);
  }
  return value.trim();
}

export function startInstant(startLocal: string): Date {
  return new Date(startLocal + ":00+03:00");
}

export function validateFields(input?: EventFields): EventFields {
  const startLocal = input?.startLocal;
  if (typeof startLocal !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(startLocal)) {
    throw new WorkflowError("Enter a date and time in Kampala time.");
  }
  const wallClock = new Date(startLocal + ":00Z");
  if (!Number.isFinite(wallClock.valueOf()) || wallClock.toISOString().slice(0, 16) !== startLocal ||
      Number(startLocal.slice(0, 4)) < 1900) {
    throw new WorkflowError("Enter a valid event date.");
  }
  return {
    title: textField(input?.title, "an event title", 180),
    venue: textField(input?.venue, "a public venue or delivery mode", 250),
    description: textField(input?.description, "a public description", 8000),
    startLocal,
  };
}

export function applyCommand(role: unknown, current: EventDraft | null, command: DraftCommand): EventDraft {
  const { operation, expectedVersion } = command;
  if (!["save", "publish", "withdraw"].includes(operation)) throw new WorkflowError("Unknown event action.");
  requireRole(role, operation);
  const slug = validateSlug(command.slug);
  if (expectedVersion !== (current?.version ?? 0)) {
    throw new WorkflowError("This draft has changed. Reopen the saved event before continuing.");
  }
  const version = expectedVersion + 1;
  if (operation === "save") {
    return { ...validateFields(command.fields), slug, version, publishedVersion: current?.publishedVersion ?? null };
  }
  if (!current) throw new WorkflowError("The draft is unavailable.");
  if (operation === "publish" && current.publishedVersion === current.version) {
    throw new WorkflowError("This version is already published.");
  }
  if (operation === "withdraw" && current.publishedVersion === null) {
    throw new WorkflowError("This event is already private.");
  }
  return { ...current, version, publishedVersion: operation === "publish" ? version : null };
}

export function publicationStatus(draft: Pick<EventDraft, "version" | "publishedVersion">): string {
  if (draft.publishedVersion === null) return "Draft";
  return draft.publishedVersion === draft.version ? "Published" : "Unpublished changes";
}
