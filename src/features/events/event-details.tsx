import { eventFormats, ticketAudiences, type PublishedEvent } from "../staff-events/model";
import { formatEventSchedule, formatEventTime, formatUgx } from "./event-time";

/** Public presentation of one event. Also used for the staff preview, so staff see exactly what visitors will. */
export function EventDetails(event: PublishedEvent) {
  const { title, description, format, venue, startsAt, endsAt, registrationClosesAt, cpdHours, capacity, tickets, contact, terms } = event;
  const where = format === "online" ? "Online" : format === "hybrid" ? `${venue} · also online` : venue;
  const hasContact = Boolean(contact.name || contact.email || contact.phone);

  return (
    <article className="min-w-0">
      <h1 className="mb-4 mt-6 break-words text-3xl font-semibold tracking-tight sm:text-4xl">{title}</h1>
      <p className="text-lg text-slate-700"><time dateTime={startsAt.toISOString()}>{formatEventSchedule(startsAt, endsAt)}</time></p>
      <p className="mt-1 break-words text-lg text-slate-700">{where}</p>

      <dl className="card mt-8 grid gap-x-8 gap-y-4 p-6 sm:grid-cols-3">
        <div>
          <dt className="text-sm font-semibold text-slate-600">Registration closes</dt>
          <dd><time dateTime={registrationClosesAt.toISOString()}>{formatEventTime(registrationClosesAt)}</time></dd>
        </div>
        <div>
          <dt className="text-sm font-semibold text-slate-600">CPD hours</dt>
          <dd>{cpdHours > 0 ? cpdHours : "Not applicable"}</dd>
        </div>
        <div>
          <dt className="text-sm font-semibold text-slate-600">Format</dt>
          <dd>{eventFormats[format]}{capacity !== null && <> · up to {capacity.toLocaleString("en-UG")} participants</>}</dd>
        </div>
      </dl>

      <section className="mt-8" aria-labelledby="tickets-heading">
        <h2 id="tickets-heading" className="text-xl font-semibold">Tickets</h2>
        {tickets.length === 0 ? <p className="mt-2">Ticket prices will be announced soon.</p> :
          <ul className="card mt-3 divide-y divide-slate-200 overflow-hidden">
            {tickets.map(ticket => (
              <li key={ticket.id} className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 px-5 py-4">
                <span className="min-w-0 break-words">
                  <span className="font-semibold">{ticket.name}</span>
                  <span className="block text-sm text-slate-600">{ticketAudiences[ticket.audience]}</span>
                </span>
                <span className="font-semibold tabular-nums text-brand-900">{formatUgx(ticket.priceUgx)}</span>
              </li>
            ))}
          </ul>}
        {tickets.some(t => t.audience === "member") &&
          <p className="mt-2 text-sm text-slate-600">Member prices apply to IIA Uganda members in good standing.</p>}
      </section>

      <section className="mt-8" aria-labelledby="about-heading">
        <h2 id="about-heading" className="text-xl font-semibold">About this event</h2>
        <p className="mt-2 max-w-prose whitespace-pre-line break-words leading-7">{description}</p>
      </section>

      {hasContact && <section className="mt-8" aria-labelledby="contact-heading">
        <h2 id="contact-heading" className="text-xl font-semibold">Contact</h2>
        <p className="mt-2 break-words">
          {contact.name && <>{contact.name}<br /></>}
          {contact.email && <><a className="text-brand-800 underline" href={`mailto:${contact.email}`}>{contact.email}</a><br /></>}
          {contact.phone && <a className="text-brand-800 underline" href={`tel:${contact.phone.replace(/[^+0-9]/g, "")}`}>{contact.phone}</a>}
        </p>
      </section>}

      {terms && <section className="mt-8" aria-labelledby="terms-heading">
        <h2 id="terms-heading" className="text-xl font-semibold">Terms and conditions</h2>
        <p className="mt-2 max-w-prose whitespace-pre-line break-words text-sm leading-6">{terms}</p>
      </section>}
    </article>
  );
}
