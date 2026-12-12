"use client";

import Link from "next/link";

export default function EventsError() {
  return (
    <section>
      <h1 className="text-3xl font-semibold">Event information is temporarily unavailable</h1>
      <p className="mt-3">Please try again in a few minutes.</p>
      <Link className="btn btn-primary mt-6" href="/events">Event directory</Link>
    </section>
  );
}
