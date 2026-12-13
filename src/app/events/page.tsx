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
      <p className="text-sm font-semibold uppercase tracking-wider text-brand-700">IIA Uganda</p>
      <h1 className="mt-2 text-3xl font-semibold tracking-tight sm:text-4xl">Upcoming events</h1>
      <p className="mt-3 max-w-2xl text-slate-600">Conferences, seminars and CPD sessions for internal auditors. Members in good standing receive member prices.</p>
      {events.length === 0 ? (
        <p className="card mt-8 p-8 text-center text-slate-600">There are no upcoming events published at the moment.</p>
      ) : (
        <ul className="mt-8 grid gap-4 sm:grid-cols-2">
          {events.map((event) => {
            const price = priceSummary(event);
            return (
              <li key={event.slug} className="card relative flex flex-col p-6 transition hover:border-brand-300 hover:shadow-md">
                <time dateTime={event.startsAt.toISOString()} className="text-sm font-medium text-brand-700">
                  {formatEventSchedule(event.startsAt, event.endsAt)}
                </time>
                <h2 className="mt-2 break-words text-xl font-semibold text-slate-900">
                  {/* The whole card is clickable; the link text stays the event title. */}
                  <Link href={`/events/${event.slug}`} className="after:absolute after:inset-0 after:rounded-2xl">{event.title}</Link>
                </h2>
                <p className="mt-1 break-words text-slate-700">{event.format === "online" ? "Online" : event.venue}</p>
                {(price || event.cpdHours > 0) && <p className="mt-auto pt-4 text-sm text-slate-600">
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
