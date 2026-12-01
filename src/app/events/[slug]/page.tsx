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
      <Link href="/events" className="text-teal-800 underline">All upcoming events</Link>
      <EventDetails {...event} />
      {event.tickets.length > 0 && event.registrationClosesAt > new Date() &&
        <Link href={`/events/${event.slug}/register`}
          className="mt-10 inline-block rounded bg-teal-900 px-5 py-3 font-semibold text-white">Register for this event</Link>}
    </>
  );
}
