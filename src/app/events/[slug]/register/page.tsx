import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { formatEventSchedule } from "@/features/events/event-time";
import { registrationAvailability } from "@/features/registrations/service";
import { RegistrationForm } from "./registration-form";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Register", robots: { index: false } };

export default async function RegisterPage({ params }: PageProps<"/events/[slug]/register">) {
  const { slug } = await params;
  const availability = await registrationAvailability(slug);
  if (!availability) notFound();
  const { event, closedReason } = availability;

  return (
    <>
      <Link href={`/events/${slug}`} className="text-teal-800 underline">Back to event details</Link>
      <h1 className="mt-6 break-words text-4xl font-semibold tracking-tight">Register: {event.title}</h1>
      <p className="mt-2 text-lg">{formatEventSchedule(event.startsAt, event.endsAt)}</p>
      {closedReason
        ? <p role="status" className="mt-8 rounded-lg border border-amber-600 bg-amber-50 p-4">{closedReason}</p>
        : <RegistrationForm slug={slug} format={event.format} tickets={event.tickets} />}
    </>
  );
}
