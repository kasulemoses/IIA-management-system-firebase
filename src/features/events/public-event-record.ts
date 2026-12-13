import {
  eventFormats, ticketAudiences, type EventContact, type EventFormat, type PublishedEvent, type TicketType,
} from "../staff-events/model.ts";

export interface PublicEvent extends PublishedEvent {
  slug: string;
}

export const slugFormat = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export class InvalidEvent extends Error {
  constructor() { super("A published event has invalid fields."); }
}

/** Returns the Date for a stored timestamp, or null when the value is not one. */
export type TimestampReader = (value: unknown) => Date | null;

/**
 * Reads a `publicEvents` document for display or registration. It works with
 * either Firebase SDK through `toDate`. Events published before event details
 * existed have only a title, venue, description and start; the rest take
 * neutral defaults.
 */
export function parsePublicEvent(slug: string, data: Record<string, unknown>, toDate: TimestampReader): PublicEvent {
  if (!slugFormat.test(slug)) throw new InvalidEvent();
  const text = (value: unknown, required = false): string => {
    if (value === undefined && !required) return "";
    if (typeof value !== "string" || (required && !value.trim())) throw new InvalidEvent();
    return value;
  };
  const instant = (value: unknown, fallback?: Date): Date => {
    if (value === undefined && fallback) return fallback;
    const date = toDate(value);
    if (!date) throw new InvalidEvent();
    return date;
  };
  const format = (data.format ?? "inPerson") as EventFormat;
  if (!Object.hasOwn(eventFormats, format)) throw new InvalidEvent();
  const startsAt = instant(data.startsAt);
  const capacity = data.capacity ?? null;
  const cpdHours = data.cpdHours ?? 0;
  if ((capacity !== null && !Number.isInteger(capacity)) || typeof cpdHours !== "number") throw new InvalidEvent();
  const storedContact = (data.contact ?? {}) as Record<string, unknown>;
  const contact: EventContact = { name: text(storedContact.name), email: text(storedContact.email), phone: text(storedContact.phone) };
  return {
    slug,
    title: text(data.title, true),
    description: text(data.description, true),
    format,
    venue: text(data.venue, format !== "online"),
    startsAt,
    endsAt: instant(data.endsAt, startsAt),
    registrationClosesAt: instant(data.registrationClosesAt, startsAt),
    cpdHours,
    capacity: capacity as number | null,
    tickets: parseTickets(data.tickets),
    contact,
    terms: text(data.terms),
  };
}

function parseTickets(value: unknown): TicketType[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new InvalidEvent();
  return value.map(t => {
    if (typeof t?.id !== "string" || typeof t.name !== "string" || !Object.hasOwn(ticketAudiences, t.audience) ||
        !Number.isInteger(t.priceUgx) || t.priceUgx < 0) throw new InvalidEvent();
    return { id: t.id, name: t.name, audience: t.audience, priceUgx: t.priceUgx };
  });
}
