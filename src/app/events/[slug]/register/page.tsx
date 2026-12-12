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
      <Link href={`/events/${slug}`} className="inline-flex items-center gap-1 text-sm font-medium text-brand-800 hover:text-brand-950">← Back to event details</Link>
      <h1 className="mt-6 break-words text-3xl font-semibold tracking-tight sm:text-4xl">Register: {event.title}</h1>
      <p className="mt-2 text-lg text-slate-600">{formatEventSchedule(event.startsAt, event.endsAt)}</p>
      {closedReason
        ? <p role="status" className="mt-8 rounded-xl border border-amber-200 bg-amber-50 p-4 text-amber-950">{closedReason}</p>
        : <RegistrationForm slug={slug} format={event.format} tickets={event.tickets} />}
    </>
  );
}
