import type { Metadata } from "next";
import { notFound } from "next/navigation";
import QRCode from "qrcode";
import { ticketByToken } from "@/features/check-in/service";
import { formatEventSchedule } from "@/features/events/event-time";
import { attendanceLabels, paymentLabels } from "@/features/registrations/model";
import { formatKampalaDateTime } from "@/lib/format/dates";
import { siteUrl } from "@/lib/site-url";
import { PrintButton } from "@/lib/ui/print-button";

export const dynamic = "force-dynamic";
// Private link: keep it out of search engines and referrer headers.
export const metadata: Metadata = { title: "Event ticket", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default async function TicketPage({ params }: PageProps<"/tickets/[token]">) {
  const { token } = await params;
  const ticket = await ticketByToken(token);
  if (!ticket) notFound();
  // The code holds this page's own link, so any phone camera opens the ticket and desks read the token from it.
  const qr = await QRCode.toString(`${siteUrl()}/tickets/${token}`, { type: "svg", errorCorrectionLevel: "M", margin: 4 });
  const { event } = ticket;

  return (
    <article className="mx-auto max-w-xl card p-6 sm:p-10 print:border-0 print:p-0 print:shadow-none">
      <p className="text-sm font-semibold uppercase tracking-wide text-brand-800">IIA Uganda event ticket</p>
      <h1 className="mt-2 break-words text-2xl font-semibold sm:text-3xl">{event.title}</h1>
      <p className="mt-2">{formatEventSchedule(new Date(event.startsAt), new Date(event.endsAt))}</p>
      {event.format !== "online" && <p className="text-slate-700">{event.venue}</p>}

      {ticket.checkedInAt
        ? <p className="mt-6 rounded-xl border border-emerald-200 bg-emerald-50 p-4 font-semibold text-emerald-900">Checked in {formatKampalaDateTime(ticket.checkedInAt)}</p>
        : <figure className="mx-auto mt-6 w-full max-w-72">
          <div role="img" aria-label="Check-in QR code" className="[&>svg]:h-auto [&>svg]:w-full" dangerouslySetInnerHTML={{ __html: qr }} />
          <figcaption className="mt-2 text-center text-sm text-slate-600">Show this code at the registration desk.</figcaption>
        </figure>}

      <dl className="mt-6 grid gap-x-8 gap-y-3 border-t border-slate-300 pt-6 sm:grid-cols-2">
        <Item label="Participant" value={ticket.fullName} />
        {ticket.organisation && <Item label="Organisation" value={ticket.organisation} />}
        <Item label="Ticket" value={ticket.ticketName} />
        {event.format === "hybrid" && <Item label="Attending" value={attendanceLabels[ticket.attendance]} />}
        <Item label="Payment" value={paymentLabels[ticket.paymentStatus]} />
        {ticket.invoiceNumber && <Item label="Invoice" value={ticket.invoiceNumber} mono />}
      </dl>
      {ticket.paymentStatus === "unpaid" && <p className="mt-6 rounded-xl border border-amber-200 bg-amber-50 p-4 print:bg-transparent print:p-0">
        Your place is held, but payment is still due. Please pay before the event, quoting invoice {ticket.invoiceNumber}, so check-in is quick.</p>}
      <PrintButton />
    </article>
  );
}

function Item({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return <div className="min-w-0">
    <dt className="text-sm text-slate-600">{label}</dt>
    <dd className={`break-words font-semibold ${mono ? "font-mono" : ""}`}>{value}</dd>
  </div>;
}
