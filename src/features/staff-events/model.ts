import { WorkflowError } from "../../lib/staff/error.ts";

export type EventRole = "editor" | "publisher";
export type Operation = "save" | "publish" | "withdraw";

export const eventFormats = { inPerson: "In person", online: "Online", hybrid: "In person and online" } as const;
export type EventFormat = keyof typeof eventFormats;

/**
 * Who may buy a ticket. "member" means an IIA Uganda member in good standing;
 * that check happens at registration (see docs/requirements.md §5).
 */
export const ticketAudiences = { member: "Members", nonMember: "Non-members", everyone: "Everyone" } as const;
export type TicketAudience = keyof typeof ticketAudiences;

export interface TicketType {
  /** Stable identifier; registrations refer to it, so it never changes after creation. */
  id: string;
  name: string;
  audience: TicketAudience;
  /** Whole Uganda shillings. Zero means free. */
  priceUgx: number;
}

export interface EventContact {
  name: string;
  email: string;
  phone: string;
}

export interface EventFields {
  title: string;
  description: string;
  format: EventFormat;
  /** Venue name and address. Empty for online-only events. */
  venue: string;
  /** Private joining link, shared only with registered participants. Never published. */
  onlineLink: string;
  /** Local Kampala date and time, in YYYY-MM-DDTHH:mm format. */
  startLocal: string;
  endLocal: string;
  registrationClosesLocal: string;
  cpdHours: number;
  /** Maximum participants, or null for no limit. */
  capacity: number | null;
  tickets: TicketType[];
  contact: EventContact;
  terms: string;
}

export interface EventDraft extends EventFields {
  slug: string;
  version: number;
  publishedVersion: number | null;
}

/** The public copy of an event. Times are instants; private fields are left out. */
export interface PublishedEvent {
  title: string;
  description: string;
  format: EventFormat;
  venue: string;
  startsAt: Date;
  endsAt: Date;
  registrationClosesAt: Date;
  cpdHours: number;
  capacity: number | null;
  tickets: TicketType[];
  contact: EventContact;
  terms: string;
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

export const limits = {
  title: 180, description: 8000, venue: 250, onlineLink: 500, terms: 4000,
  tickets: 10, ticketName: 80, maxPriceUgx: 100_000_000, maxCpdHours: 100, maxCapacity: 100_000,
  contactName: 120, contactEmail: 254, contactPhone: 30,
} as const;

export const blankFields: EventFields = {
  title: "", description: "", format: "inPerson", venue: "", onlineLink: "",
  startLocal: "", endLocal: "", registrationClosesLocal: "", cpdHours: 0, capacity: null,
  tickets: [], contact: { name: "", email: "", phone: "" }, terms: "",
};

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

function requiredText(value: unknown, label: string, maxLength: number): string {
  if (typeof value !== "string" || !value.trim() || value.trim().length > maxLength) {
    throw new WorkflowError(`Enter ${label} (up to ${maxLength} characters).`);
  }
  return value.trim();
}

function optionalText(value: unknown, label: string, maxLength: number): string {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string" || value.trim().length > maxLength) {
    throw new WorkflowError(`Keep ${label} to ${maxLength} characters.`);
  }
  return value.trim();
}

/** Converts Kampala wall-clock time (UTC+3 all year) to an instant. */
export function startInstant(local: string): Date {
  return new Date(local + ":00+03:00");
}

function localTime(value: unknown, label: string): string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) {
    throw new WorkflowError(`Enter ${label} in Kampala time.`);
  }
  const wallClock = new Date(value + ":00Z");
  if (!Number.isFinite(wallClock.valueOf()) || wallClock.toISOString().slice(0, 16) !== value ||
      Number(value.slice(0, 4)) < 1900) {
    throw new WorkflowError(`Enter a valid ${label}.`);
  }
  return value;
}

function validateTickets(input: unknown): TicketType[] {
  if (!Array.isArray(input) || input.length === 0) throw new WorkflowError("Add at least one ticket type.");
  if (input.length > limits.tickets) throw new WorkflowError(`Use up to ${limits.tickets} ticket types.`);
  const ids = new Set<string>();
  return input.map((raw: Partial<TicketType>, index) => {
    const position = `ticket ${index + 1}`;
    if (typeof raw?.id !== "string" || !/^[a-z0-9-]{1,40}$/.test(raw.id) || ids.has(raw.id)) {
      throw new WorkflowError(`Reopen the event: ${position} has an invalid identifier.`);
    }
    ids.add(raw.id);
    if (!Object.hasOwn(ticketAudiences, raw.audience as string)) throw new WorkflowError(`Choose who can buy ${position}.`);
    if (!Number.isInteger(raw.priceUgx) || raw.priceUgx! < 0 || raw.priceUgx! > limits.maxPriceUgx) {
      throw new WorkflowError(`Enter a whole-shilling price for ${position} (0 for free).`);
    }
    return {
      id: raw.id,
      name: requiredText(raw.name, `a name for ${position}`, limits.ticketName),
      audience: raw.audience as TicketAudience,
      priceUgx: raw.priceUgx!,
    };
  });
}

function validateOnlineLink(value: unknown, format: EventFormat): string {
  const link = optionalText(value, "the online link", limits.onlineLink);
  if (!link) return "";
  if (format === "inPerson") throw new WorkflowError("Remove the online link or choose an online format.");
  let url: URL;
  try { url = new URL(link); } catch { throw new WorkflowError("Enter the online link as a full https:// address."); }
  if (url.protocol !== "https:") throw new WorkflowError("Enter the online link as a full https:// address.");
  return link;
}

function validateContact(input: Partial<EventContact> | undefined): EventContact {
  const email = optionalText(input?.email, "the contact email", limits.contactEmail).toLowerCase();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new WorkflowError("Enter a valid contact email.");
  const phone = optionalText(input?.phone, "the contact phone", limits.contactPhone);
  if (phone && !/^\+?[0-9 ()-]{7,30}$/.test(phone)) throw new WorkflowError("Enter a valid contact phone number.");
  return { name: optionalText(input?.name, "the contact name", limits.contactName), email, phone };
}

export function validateFields(input?: Partial<EventFields>): EventFields {
  if (!input || typeof input !== "object") throw new WorkflowError("Enter the event details.");
  const format = input.format as EventFormat;
  if (!Object.hasOwn(eventFormats, format)) throw new WorkflowError("Choose how the event is delivered.");
  const startLocal = localTime(input.startLocal, "start date and time");
  const endLocal = localTime(input.endLocal, "end date and time");
  if (endLocal <= startLocal) throw new WorkflowError("The event must end after it starts.");
  const registrationClosesLocal = input.registrationClosesLocal
    ? localTime(input.registrationClosesLocal, "registration closing date and time")
    : startLocal;
  if (registrationClosesLocal > endLocal) throw new WorkflowError("Registration must close before the event ends.");
  const cpdHours = Number(input.cpdHours ?? 0);
  if (!Number.isFinite(cpdHours) || cpdHours < 0 || cpdHours > limits.maxCpdHours || (cpdHours * 2) % 1 !== 0) {
    throw new WorkflowError(`Enter CPD hours from 0 to ${limits.maxCpdHours}, in half hours.`);
  }
  const capacity = input.capacity ?? null;
  if (capacity !== null && (!Number.isInteger(capacity) || capacity < 1 || capacity > limits.maxCapacity)) {
    throw new WorkflowError(`Enter a capacity from 1 to ${limits.maxCapacity.toLocaleString("en-UG")}, or leave it empty for no limit.`);
  }
  return {
    title: requiredText(input.title, "an event title", limits.title),
    description: requiredText(input.description, "a public description", limits.description),
    format,
    venue: format === "online"
      ? optionalText(input.venue, "the venue", limits.venue)
      : requiredText(input.venue, "the venue name and address", limits.venue),
    onlineLink: validateOnlineLink(input.onlineLink, format),
    startLocal, endLocal, registrationClosesLocal, cpdHours, capacity,
    tickets: validateTickets(input.tickets),
    contact: validateContact(input.contact),
    terms: optionalText(input.terms, "the terms", limits.terms),
  };
}

/**
 * Fills fields that drafts saved before event details existed do not have,
 * so older drafts open in the editor. Saving them runs full validation.
 */
export function normalizeDraft(stored: Partial<EventDraft> & Pick<EventDraft, "slug" | "version">): EventDraft {
  return {
    ...blankFields,
    ...stored,
    endLocal: stored.endLocal ?? "",
    registrationClosesLocal: stored.registrationClosesLocal ?? "",
    contact: { ...blankFields.contact, ...stored.contact },
    tickets: stored.tickets ?? [],
    publishedVersion: stored.publishedVersion ?? null,
  };
}

export function toPublishedEvent(draft: EventDraft): PublishedEvent {
  const fields = validateFields(draft);
  return {
    title: fields.title, description: fields.description, format: fields.format, venue: fields.venue,
    startsAt: startInstant(fields.startLocal), endsAt: startInstant(fields.endLocal),
    registrationClosesAt: startInstant(fields.registrationClosesLocal),
    cpdHours: fields.cpdHours, capacity: fields.capacity, tickets: fields.tickets,
    contact: fields.contact, terms: fields.terms,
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
  if (operation === "publish") {
    if (current.publishedVersion === current.version) throw new WorkflowError("This version is already published.");
    validateFields(current);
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
