"use client";

import { useRef, useState, type FormEvent } from "react";
import type { EventFormat, TicketType } from "@/features/staff-events/model";
import { ticketAudiences } from "@/features/staff-events/model";
import { formatUgx } from "@/features/events/event-time";
import { registrationLimits as max, type RegistrationInput } from "@/features/registrations/model";
import { submitRegistration } from "./actions";

type Result = Extract<Awaited<ReturnType<typeof submitRegistration>>, { ok: true }>["value"];

export function RegistrationForm({ slug, format, tickets }: { slug: string; format: EventFormat; tickets: TicketType[] }) {
  const [ticketId, setTicketId] = useState(tickets.length === 1 ? tickets[0].id : "");
  const [invoiceOrganisation, setInvoiceOrganisation] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<Result>();
  const errorRef = useRef<HTMLParagraphElement>(null);
  const ticket = tickets.find(t => t.id === ticketId);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const value = (name: string) => String(form.get(name) ?? "");
    const input: RegistrationInput = {
      ticketId, fullName: value("fullName"), certificateName: value("certificateName"), email: value("email"),
      phone: value("phone"), organisation: value("organisation"), jobTitle: value("jobTitle"),
      memberNumber: value("memberNumber"), attendance: value("attendance") as RegistrationInput["attendance"],
      invoiceOrganisation, consent: form.get("consent") === "on", website: value("website"),
    };
    setBusy(true); setError("");
    try {
      const response = await submitRegistration(slug, input);
      if (response.ok) { setResult(response.value); window.scrollTo({ top: 0 }); }
      else { setError(response.message); requestAnimationFrame(() => errorRef.current?.scrollIntoView({ block: "center" })); }
    } catch {
      setError("We could not confirm your registration. Check your email before trying again.");
    } finally { setBusy(false); }
  }

  if (result) return (
    <section className="mt-8 rounded-lg border border-teal-700 bg-white p-6" aria-labelledby="done-heading">
      <h2 id="done-heading" className="text-2xl font-semibold text-teal-900">You are registered</h2>
      <p className="mt-3">{result.ticketName} ticket · {formatUgx(result.amountUgx)}</p>
      {result.invoicePath ? <>
        <p className="mt-3">Your place is held. Invoice <strong>{result.invoiceNumber}</strong> has been issued; please quote it when you pay.
          We have also sent the invoice link to your email.</p>
        <a className="mt-5 inline-block rounded bg-teal-900 px-4 py-2 font-semibold text-white" href={result.invoicePath}>View and print your invoice</a>
      </> : <p className="mt-3">No payment is needed for this ticket. A confirmation has been sent to your email.</p>}
      <p className="mt-5">Show your ticket&apos;s QR code at the registration desk on the day. The ticket link is in your email too.</p>
      <a className="mt-3 inline-block rounded border border-teal-900 px-4 py-2 font-semibold text-teal-900" href={result.ticketPath}>View your ticket</a>
    </section>
  );

  return (
    <form onSubmit={submit} className="registration mt-8 grid gap-8">
      <fieldset disabled={busy} className="grid gap-8">
        <fieldset className="grid gap-3">
          <legend className="mb-2 text-xl font-semibold">Ticket</legend>
          {tickets.map(t => (
            <label key={t.id} className="ticket-option cursor-pointer rounded-lg border border-stone-300 bg-white p-4 has-[:checked]:border-teal-700 has-[:checked]:ring-2 has-[:checked]:ring-teal-700/30">
              <input type="radio" name="ticket" required className="mt-1" checked={ticketId === t.id} onChange={() => setTicketId(t.id)} />
              <span className="flex min-w-0 flex-1 flex-wrap justify-between gap-x-4">
                <span className="break-words"><span className="font-semibold">{t.name}</span>
                  <span className="block text-sm text-slate-600">{ticketAudiences[t.audience]}</span></span>
                <span className="font-semibold tabular-nums">{formatUgx(t.priceUgx)}</span>
              </span>
            </label>
          ))}
        </fieldset>

        {ticket?.audience === "member" && <label>IIA membership number
          <input name="memberNumber" required maxLength={max.memberNumber} autoComplete="off" aria-describedby="member-hint" />
          <small id="member-hint">Your IIA Global member ID. Member prices are for members in good standing.</small>
        </label>}

        <fieldset className="grid gap-4">
          <legend className="mb-2 text-xl font-semibold">Your details</legend>
          <label>Full name<input name="fullName" required maxLength={max.name} autoComplete="name" /></label>
          <label><span>Name on certificate <span className="font-normal text-slate-600">(if different)</span></span>
            <input name="certificateName" maxLength={max.name} /></label>
          <div className="grid gap-4 sm:grid-cols-2">
            <label>Email<input name="email" type="email" required maxLength={max.email} autoComplete="email" /></label>
            <label>Phone<input name="phone" type="tel" required maxLength={max.phone} autoComplete="tel" placeholder="+256 …" /></label>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <label>Organisation<input name="organisation" maxLength={max.organisation} autoComplete="organization" required={invoiceOrganisation} /></label>
            <label>Job title<input name="jobTitle" maxLength={max.jobTitle} autoComplete="organization-title" /></label>
          </div>
          <label className="choice"><input type="checkbox" checked={invoiceOrganisation} onChange={e => setInvoiceOrganisation(e.target.checked)} />
            Address the invoice to my organisation</label>
          {format === "hybrid" && <fieldset className="grid gap-2">
            <legend className="mb-1 font-semibold">How will you attend?</legend>
            <label className="choice"><input type="radio" name="attendance" value="inPerson" required /> In person</label>
            <label className="choice"><input type="radio" name="attendance" value="online" /> Online</label>
          </fieldset>}
        </fieldset>

        <div className="hidden" aria-hidden="true">
          <label>Website<input name="website" tabIndex={-1} autoComplete="off" /></label>
        </div>

        <label className="choice items-start"><input type="checkbox" name="consent" required className="mt-1" />
          <span>I confirm these details are correct and agree that IIA Uganda may use them to manage my registration, invoice and certificate.</span></label>

        {error && <p ref={errorRef} role="alert" className="font-semibold text-orange-800">{error}</p>}
        <div><button className="rounded bg-teal-900 px-5 py-2.5 font-semibold text-white disabled:opacity-60" disabled={busy || !ticket}>
          {busy ? "Registering…" : ticket && ticket.priceUgx > 0 ? "Register and get invoice" : "Register"}</button></div>
      </fieldset>
    </form>
  );
}
