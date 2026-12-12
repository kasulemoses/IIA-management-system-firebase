import { EventDetails } from "@/features/events/event-details";
import Link from "next/link";
import { notFound } from "next/navigation";
import { findPublicEvent } from "@/features/events/public-events";

export const dynamic = "force-dynamic";

export default async function EventPage({ params }: PageProps<"/events/[slug]">) {
  const event = await findPublicEvent((await params).slug);
  if (!event) notFound();

  return (
    <>
      <Link href="/events" className="inline-flex items-center gap-1 text-sm font-medium text-brand-800 hover:text-brand-950">← All upcoming events</Link>
      <EventDetails {...event} />
      {event.tickets.length > 0 && event.registrationClosesAt > new Date() &&
        <Link href={`/events/${event.slug}/register`}
          className="btn btn-primary mt-10 px-6 py-3">Register for this event</Link>}
    </>
  );
}
