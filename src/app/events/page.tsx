import Link from "next/link";
import { listUpcomingEvents, type PublicEvent } from "@/features/events/public-events";
import { formatEventSchedule, formatUgx } from "@/features/events/event-time";

export const dynamic = "force-dynamic";

function priceSummary(event: PublicEvent): string | null {
  if (!event.tickets.length) return null;
  const lowest = Math.min(...event.tickets.map(t => t.priceUgx));
  return lowest === 0 ? "Free tickets available" : `From ${formatUgx(lowest)}`;
}

export default async function EventsPage() {
  const events = await listUpcomingEvents();

  return (
    <>
      <h1 className="mb-8 text-4xl font-semibold tracking-tight">Upcoming events</h1>
      {events.length === 0 ? (
        <p>There are no upcoming events published at the moment.</p>
      ) : (
        <ul className="divide-y divide-stone-300 border-y border-stone-300">
          {events.map((event) => {
            const price = priceSummary(event);
            return (
              <li key={event.slug} className="py-6">
                <time dateTime={event.startsAt.toISOString()} className="text-sm text-slate-600">
                  {formatEventSchedule(event.startsAt, event.endsAt)}
                </time>
                <h2 className="mt-2 break-words text-2xl font-semibold text-teal-900">
                  <Link href={`/events/${event.slug}`} className="underline-offset-4 hover:underline">{event.title}</Link>
                </h2>
                <p className="mt-1 break-words">{event.format === "online" ? "Online" : event.venue}</p>
                {(price || event.cpdHours > 0) && <p className="mt-1 text-sm text-slate-700">
                  {[price, event.cpdHours > 0 ? `${event.cpdHours} CPD hours` : null].filter(Boolean).join(" · ")}
                </p>}
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
