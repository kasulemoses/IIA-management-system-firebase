"use client";

import {
  blankFields, eventFormats, limits, ticketAudiences,
  type EventFields, type EventFormat, type TicketAudience,
} from "@/features/staff-events/model";

/** Editor state. Numbers stay as typed text until saving, so partial input is never lost. */
export interface EventForm extends Omit<EventFields, "cpdHours" | "capacity" | "tickets"> {
  cpdHours: string;
  capacity: string;
  tickets: { id: string; name: string; audience: TicketAudience; price: string }[];
}

const newTicketId = () => "t-" + crypto.randomUUID().slice(0, 8);

/** A new event starts with the two prices IIA Uganda uses most. */
export function newEventForm(): EventForm {
  return {
    ...toForm(blankFields),
    tickets: [
      { id: newTicketId(), name: "Member", audience: "member", price: "" },
      { id: newTicketId(), name: "Non-member", audience: "nonMember", price: "" },
    ],
  };
}

export function toForm(fields: EventFields): EventForm {
  return {
    ...fields,
    contact: { ...fields.contact },
    cpdHours: fields.cpdHours ? String(fields.cpdHours) : "",
    capacity: fields.capacity === null ? "" : String(fields.capacity),
    tickets: fields.tickets.map(t => ({ id: t.id, name: t.name, audience: t.audience, price: String(t.priceUgx) })),
  };
}

/** Converts typed text to numbers. Unparseable input becomes -1 so the server reports a clear message. */
export function toFields(form: EventForm): EventFields {
  const number = (text: string) => {
    const value = Number(text.replace(/[,\s]/g, ""));
    return text.trim() === "" || !Number.isFinite(value) ? -1 : value;
  };
  return {
    ...form,
    cpdHours: form.cpdHours.trim() === "" ? 0 : number(form.cpdHours),
    capacity: form.capacity.trim() === "" ? null : number(form.capacity),
    tickets: form.tickets.map(t => ({ id: t.id, name: t.name, audience: t.audience, priceUgx: number(t.price) })),
  };
}

export function EventFormFields({ form, onChange, slug, onSlugChange, slugLocked }: {
  form: EventForm;
  onChange: (next: EventForm) => void;
  slug: string;
  onSlugChange: (slug: string) => void;
  slugLocked: boolean;
}) {
  const set = <K extends keyof EventForm>(key: K, value: EventForm[K]) => onChange({ ...form, [key]: value });
  const setTicket = (index: number, patch: Partial<EventForm["tickets"][number]>) =>
    set("tickets", form.tickets.map((t, i) => i === index ? { ...t, ...patch } : t));

  return <>
    <fieldset className="grid gap-4">
      <legend className="section-title">Basics</legend>
      <label>Event title<input required maxLength={limits.title} value={form.title} onChange={e => set("title", e.target.value)} /></label>
      <label>Public link ending<input required maxLength={100} pattern="[a-z0-9]+(-[a-z0-9]+)*" placeholder="annual-audit-conference"
        readOnly={slugLocked} value={slug} onChange={e => onSlugChange(e.target.value)} aria-describedby="slug-hint" /></label>
      <small id="slug-hint">The link /events/{slug || "your-event"} stays the same after the first save.</small>
      <label>Public description<textarea required rows={6} maxLength={limits.description} value={form.description} onChange={e => set("description", e.target.value)} /></label>
    </fieldset>

    <fieldset className="grid gap-4">
      <legend className="section-title">When (Kampala time)</legend>
      <div className="grid gap-4 sm:grid-cols-2">
        <label>Starts<input type="datetime-local" required value={form.startLocal} onChange={e => set("startLocal", e.target.value)} /></label>
        <label>Ends<input type="datetime-local" required value={form.endLocal} min={form.startLocal || undefined} onChange={e => set("endLocal", e.target.value)} /></label>
      </div>
      <label>Registration closes<input type="datetime-local" value={form.registrationClosesLocal}
        onChange={e => set("registrationClosesLocal", e.target.value)} aria-describedby="closes-hint" /></label>
      <small id="closes-hint">Leave empty to close registration when the event starts.</small>
    </fieldset>

    <fieldset className="grid gap-4">
      <legend className="section-title">Where</legend>
      <div role="radiogroup" aria-label="Format" className="flex flex-wrap gap-x-6 gap-y-2">
        {(Object.keys(eventFormats) as EventFormat[]).map(format =>
          <label key={format} className="choice"><input type="radio" name="format" checked={form.format === format}
            onChange={() => set("format", format)} /> {eventFormats[format]}</label>)}
      </div>
      {form.format !== "online" &&
        <label>Venue name and address<input required maxLength={limits.venue} value={form.venue} onChange={e => set("venue", e.target.value)} /></label>}
      {form.format !== "inPerson" && <>
        <label>Online joining link<input type="url" maxLength={limits.onlineLink} placeholder="https://" value={form.onlineLink}
          onChange={e => set("onlineLink", e.target.value)} aria-describedby="link-hint" /></label>
        <small id="link-hint">Private. It is never shown on the website and will be shared only with registered participants.</small>
      </>}
    </fieldset>

    <fieldset className="grid gap-4">
      <legend className="section-title">Tickets</legend>
      <ul className="grid gap-3">
        {form.tickets.map((ticket, index) => <li key={ticket.id} className="ticket-row">
          <label>Ticket name<input required maxLength={limits.ticketName} value={ticket.name} onChange={e => setTicket(index, { name: e.target.value })} /></label>
          <label>Who can buy<select value={ticket.audience} onChange={e => setTicket(index, { audience: e.target.value as TicketAudience })}>
            {(Object.keys(ticketAudiences) as TicketAudience[]).map(a => <option key={a} value={a}>{ticketAudiences[a]}</option>)}
          </select></label>
          <label>Price (UGX)<input inputMode="numeric" required placeholder="0 for free" value={ticket.price}
            onChange={e => setTicket(index, { price: e.target.value })} /></label>
          <button type="button" disabled={form.tickets.length === 1} aria-label={`Remove ticket ${ticket.name || index + 1}`}
            onClick={() => set("tickets", form.tickets.filter((_, i) => i !== index))}>Remove</button>
        </li>)}
      </ul>
      {form.tickets.length < limits.tickets && <div>
        <button type="button" onClick={() => set("tickets", [...form.tickets, { id: newTicketId(), name: "", audience: "everyone", price: "" }])}>
          Add ticket type</button>
      </div>}
    </fieldset>

    <fieldset className="grid gap-4">
      <legend className="section-title">Capacity and CPD</legend>
      <div className="grid gap-4 sm:grid-cols-2">
        <label>Maximum participants<input inputMode="numeric" placeholder="No limit" value={form.capacity} onChange={e => set("capacity", e.target.value)} /></label>
        <label>CPD hours<input inputMode="decimal" placeholder="0" value={form.cpdHours} onChange={e => set("cpdHours", e.target.value)} /></label>
      </div>
    </fieldset>

    <fieldset className="grid gap-4">
      <legend className="section-title">Contact person (optional)</legend>
      <div className="grid gap-4 sm:grid-cols-3">
        <label>Name<input maxLength={limits.contactName} value={form.contact.name} onChange={e => set("contact", { ...form.contact, name: e.target.value })} /></label>
        <label>Email<input type="email" maxLength={limits.contactEmail} value={form.contact.email} onChange={e => set("contact", { ...form.contact, email: e.target.value })} /></label>
        <label>Phone<input type="tel" maxLength={limits.contactPhone} value={form.contact.phone} onChange={e => set("contact", { ...form.contact, phone: e.target.value })} /></label>
      </div>
    </fieldset>

    <fieldset className="grid gap-4">
      <legend className="section-title">Terms (optional)</legend>
      <label>Terms and conditions<textarea rows={4} maxLength={limits.terms} value={form.terms} onChange={e => set("terms", e.target.value)} /></label>
    </fieldset>
  </>;
}
