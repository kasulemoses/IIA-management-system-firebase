import "server-only";
import {
  Timestamp, collection, doc, getDoc, getDocs, limit, orderBy, query, where,
  type DocumentData, type QueryDocumentSnapshot,
} from "firebase/firestore/lite";
import { publicFirestore } from "../../lib/firebase/public-firestore.ts";
import {
  eventFormats, ticketAudiences, type EventContact, type EventFormat, type PublishedEvent, type TicketType,
} from "../staff-events/model.ts";

export interface PublicEvent extends PublishedEvent {
  slug: string;
}

const slugFormat = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

class InvalidEvent extends Error {
  constructor() { super("A published event has invalid fields."); }
}

const text = (value: unknown, required = false): string => {
  if (value === undefined && !required) return "";
  if (typeof value !== "string" || (required && !value.trim())) throw new InvalidEvent();
  return value;
};

const instant = (value: unknown, fallback?: Date): Date => {
  if (value === undefined && fallback) return fallback;
  if (!(value instanceof Timestamp)) throw new InvalidEvent();
  return value.toDate();
};

function tickets(value: unknown): TicketType[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new InvalidEvent();
  return value.map(t => {
    if (typeof t?.id !== "string" || typeof t.name !== "string" || !Object.hasOwn(ticketAudiences, t.audience) ||
        !Number.isInteger(t.priceUgx) || t.priceUgx < 0) throw new InvalidEvent();
    return { id: t.id, name: t.name, audience: t.audience, priceUgx: t.priceUgx };
  });
}

/**
 * Reads only the fields the website displays. Events published before event
 * details existed have just a title, venue, description and start; the rest
 * take neutral defaults.
 */
function readPublicEvent(snapshot: QueryDocumentSnapshot<DocumentData>): PublicEvent {
  const data = snapshot.data();
  if (!slugFormat.test(snapshot.id)) throw new InvalidEvent();
  const format = (data.format ?? "inPerson") as EventFormat;
  if (!Object.hasOwn(eventFormats, format)) throw new InvalidEvent();
  const startsAt = instant(data.startsAt);
  const capacity = data.capacity ?? null;
  const cpdHours = data.cpdHours ?? 0;
  if ((capacity !== null && !Number.isInteger(capacity)) || typeof cpdHours !== "number") throw new InvalidEvent();
  const contact: EventContact = {
    name: text(data.contact?.name), email: text(data.contact?.email), phone: text(data.contact?.phone),
  };
  return {
    slug: snapshot.id,
    title: text(data.title, true),
    description: text(data.description, true),
    format,
    venue: text(data.venue, format !== "online"),
    startsAt,
    endsAt: instant(data.endsAt, startsAt),
    registrationClosesAt: instant(data.registrationClosesAt, startsAt),
    cpdHours, capacity,
    tickets: tickets(data.tickets),
    contact,
    terms: text(data.terms),
  };
}

export async function listUpcomingEvents(): Promise<PublicEvent[]> {
  const events = collection(publicFirestore(), "publicEvents");
  const upcoming = query(events, where("startsAt", ">=", Timestamp.now()), orderBy("startsAt"), limit(20));
  return (await getDocs(upcoming)).docs.map(readPublicEvent);
}

export async function findPublicEvent(slug: string): Promise<PublicEvent | null> {
  if (!slugFormat.test(slug)) return null;
  const snapshot = await getDoc(doc(publicFirestore(), "publicEvents", slug));
  return snapshot.exists() ? readPublicEvent(snapshot) : null;
}

export { formatEventTime } from "./event-time.ts";
