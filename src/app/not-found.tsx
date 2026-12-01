import Link from "next/link";

export default function NotFound() {
  return (
    <>
      <h1 className="text-3xl font-semibold">Page unavailable</h1>
      <p className="my-4">Check the link or browse the current event listings.</p>
      <Link className="text-teal-800 underline" href="/events">View upcoming events</Link>
    </>
  );
}
