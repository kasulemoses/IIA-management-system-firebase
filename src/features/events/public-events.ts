import "server-only";
import {
  Timestamp, collection, doc, getDoc, getDocs, limit, orderBy, query, where,
  type DocumentData, type QueryDocumentSnapshot,
} from "firebase/firestore/lite";
import { publicFirestore } from "../../lib/firebase/public-firestore.ts";

export interface PublicEvent {
  slug: string;
  title: string;
  venue: string;
  description: string;
  startsAt: Date;
}

const slugFormat = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function readPublicEvent(snapshot: QueryDocumentSnapshot<DocumentData>): PublicEvent {
  const { title, venue, description, startsAt } = snapshot.data();
  if (!slugFormat.test(snapshot.id) || typeof title !== "string" || !title.trim() ||
      typeof venue !== "string" || !venue.trim() || typeof description !== "string" ||
      !description.trim() || !(startsAt instanceof Timestamp)) {
    throw new Error("A published event has invalid fields.");
  }
  return { slug: snapshot.id, title, venue, description, startsAt: startsAt.toDate() };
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

const eventDate = new Intl.DateTimeFormat("en-UG", {
  timeZone: "Africa/Kampala", weekday: "long", day: "numeric",
  month: "long", year: "numeric", hour: "numeric", minute: "2-digit",
});

export function formatEventTime(date: Date): string {
  return `${eventDate.format(date)} EAT`;
}
