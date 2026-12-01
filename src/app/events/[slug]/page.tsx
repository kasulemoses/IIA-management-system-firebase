import Link from "next/link";
import { notFound } from "next/navigation";
import { findPublicEvent, formatEventTime } from "@/features/events/public-events";

export const dynamic = "force-dynamic";

export default async function EventPage({ params }: PageProps<"/events/[slug]">) {
  const event = await findPublicEvent((await params).slug);
  if (!event) notFound();

  return (
    <article>
      <Link href="/events" className="text-teal-800 underline">All upcoming events</Link>
      <h1 className="my-6 text-4xl font-semibold tracking-tight">{event.title}</h1>
      <p><time dateTime={event.startsAt.toISOString()}>{formatEventTime(event.startsAt)}</time></p>
      <p>{event.venue}</p>
      <p className="mt-8 max-w-prose whitespace-pre-line leading-7">{event.description}</p>
    </article>
  );
}
