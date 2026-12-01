import Link from "next/link";
import { formatEventTime, listUpcomingEvents } from "@/features/events/public-events";

export const dynamic = "force-dynamic";

export default async function EventsPage() {
  const events = await listUpcomingEvents();

  return (
    <>
      <h1 className="mb-8 text-4xl font-semibold tracking-tight">Upcoming events</h1>
      {events.length === 0 ? (
        <p>There are no upcoming events published at the moment.</p>
      ) : (
        <ul className="divide-y divide-stone-300 border-y border-stone-300">
          {events.map((event) => (
            <li key={event.slug} className="py-6">
              <time dateTime={event.startsAt.toISOString()} className="text-sm text-slate-600">
                {formatEventTime(event.startsAt)}
              </time>
              <h2 className="mt-2 text-2xl font-semibold text-teal-900">
                <Link href={`/events/${event.slug}`} className="underline-offset-4 hover:underline">{event.title}</Link>
              </h2>
              <p className="mt-1">{event.venue}</p>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
