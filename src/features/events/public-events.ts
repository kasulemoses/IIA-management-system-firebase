import "server-only";
import { Timestamp, collection, doc, getDoc, getDocs, limit, orderBy, query, where } from "firebase/firestore/lite";
import { publicFirestore } from "../../lib/firebase/public-firestore.ts";
import { parsePublicEvent, slugFormat, type PublicEvent } from "./public-event-record.ts";

export type { PublicEvent };

const toDate = (value: unknown) => value instanceof Timestamp ? value.toDate() : null;

export async function listUpcomingEvents(): Promise<PublicEvent[]> {
  const events = collection(publicFirestore(), "publicEvents");
  const upcoming = query(events, where("startsAt", ">=", Timestamp.now()), orderBy("startsAt"), limit(20));
  return (await getDocs(upcoming)).docs.map(snapshot => parsePublicEvent(snapshot.id, snapshot.data(), toDate));
}

export async function findPublicEvent(slug: string): Promise<PublicEvent | null> {
  if (!slugFormat.test(slug)) return null;
  const snapshot = await getDoc(doc(publicFirestore(), "publicEvents", slug));
  return snapshot.exists() ? parsePublicEvent(snapshot.id, snapshot.data(), toDate) : null;
}

export { formatEventTime } from "./event-time.ts";
