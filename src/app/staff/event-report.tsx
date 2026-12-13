"use client";

import { useEffect, useState } from "react";
import type { User } from "firebase/auth";
import { formatEventSchedule, formatUgx } from "@/features/events/event-time";
import { paymentMethods } from "@/features/payments/model";
import { formatKampalaDateTime } from "@/lib/format/dates";
import { getEventReport } from "./registration-actions";

type View = Extract<Awaited<ReturnType<typeof getEventReport>>, { ok: true }>["value"];

const number = (value: number) => value.toLocaleString("en-UG");
/** Report totals say "UGX 0" rather than the ticket wording "Free". */
const money = (amount: number) => amount === 0 ? "UGX 0" : formatUgx(amount);
const share = (part: number, whole: number) => whole ? ` (${Math.round(part / whole * 100)}%)` : "";

export function EventReportPanel({ user, slug }: { user: User; slug: string }) {
  const [view, setView] = useState<View>();
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [busy, setBusy] = useState(true);

  useEffect(() => {
    let current = true;
    void user.getIdToken().then(token => getEventReport(token, slug)).then(r => {
      if (!current) return;
      if (r.ok) { setView(r.value); setError(""); } else setError(r.message);
    }).catch(() => { if (current) setError("Could not load the report. Try again."); })
      .finally(() => { if (current) setBusy(false); });
    return () => { current = false; };
  }, [user, slug, refresh]);

  if (error) return <p role="alert">{error}</p>;
  if (!view) return <p role="status">Preparing the report…</p>;
  const { report: r, event } = view;
  const t = r.totals;

  return <section aria-label="Event report" className="grid gap-8">
    <div className="flex flex-wrap items-baseline justify-between gap-3">
      <p className="text-stone-700">{formatEventSchedule(new Date(event.startsAt), new Date(event.endsAt))}
        <span className="block text-sm">Report as at {formatKampalaDateTime(view.generatedAt)}</span></p>
      <div className="flex gap-2 print:hidden">
        <button disabled={busy} onClick={() => { setBusy(true); setRefresh(n => n + 1); }}>Refresh</button>
        <button onClick={() => window.print()}>Print</button>
      </div>
    </div>

    {t.registered === 0 ? <p>Nobody has registered yet, so there is nothing to report.</p> : <>
      <dl className="report-tiles">
        <Tile label="Registered" value={number(t.registered)} note={event.capacity === null ? "No place limit" : `of ${number(event.capacity)} places`} />
        <Tile label="Checked in" value={number(t.checkedIn)} note={`of ${number(t.inPerson)} attending in person${share(t.checkedIn, t.inPerson)}`} />
        <Tile label={r.ended ? "No-shows" : "Not yet checked in"} value={number(t.notCheckedIn)} note="In-person registrations" />
        <Tile label="Paid" value={number(t.paid)} note={`${number(t.free)} free ${t.free === 1 ? "ticket" : "tickets"}`} />
        <Tile label="Awaiting payment" value={number(t.unpaid)}
          note={t.admittedUnpaid ? `${number(t.admittedUnpaid)} admitted with payment pending` : "Invoices not yet paid"} />
        {t.online > 0 && <Tile label="Attending online" value={number(t.online)} note="Not checked in at a desk" />}
      </dl>

      {r.finance && <section aria-labelledby="income-heading">
        <h2 id="income-heading">Income</h2>
        <dl className="report-tiles money">
          <Tile label="Invoiced" value={money(r.finance.invoicedUgx)} />
          <Tile label="Received" value={money(r.finance.receivedUgx)} note="Approved payments with receipts" />
          <Tile label="Outstanding" value={money(r.finance.outstandingUgx)} />
        </dl>
        {r.finance.byMethod.length > 0
          ? <Table caption="Received by payment method" head={["Method", "Payments", "Amount"]}
            rows={r.finance.byMethod.map(m => [paymentMethods[m.method], number(m.count), money(m.amountUgx)])} />
          : <p className="mt-3">No payments have been approved for this event yet.</p>}
      </section>}

      <Table caption="Tickets" head={["Ticket", "Registered", "Checked in"]}
        rows={r.tickets.map(k => [k.name, number(k.registered), number(k.checkedIn)])} />

      <Table caption="Members and non-members" head={["Group", "Registered"]} rows={[
        ["IIA Uganda members (verified)", number(r.members.verified) + share(r.members.verified, t.registered)],
        ["Non-members", number(r.members.others) + share(r.members.others, t.registered)],
      ]} />

      <section aria-labelledby="organisations-heading">
        <h2 id="organisations-heading">Organisations represented</h2>
        <p className="mb-3">{number(r.organisations.distinct)} {r.organisations.distinct === 1 ? "organisation" : "organisations"}
          {r.organisations.notGiven > 0 && <>; {number(r.organisations.notGiven)} {r.organisations.notGiven === 1 ? "person" : "people"} gave none</>}.
          {r.organisations.distinct > r.organisations.top.length && <> The {r.organisations.top.length} largest are shown; the attendee list has them all.</>}</p>
        {r.organisations.top.length > 0 &&
          <Table caption="Largest organisations" head={["Organisation", "Registered"]} rows={r.organisations.top.map(o => [o.label, number(o.count)])} hideCaption />}
      </section>
    </>}
  </section>;
}

function Tile({ label, value, note }: { label: string; value: string; note?: string }) {
  return <div className="report-tile">
    <dt>{label}</dt>
    <dd className="report-value">{value}</dd>
    {note && <dd className="report-note">{note}</dd>}
  </div>;
}

function Table({ caption, head, rows, hideCaption = false }: { caption: string; head: string[]; rows: string[][]; hideCaption?: boolean }) {
  return <table className="report-table">
    <caption className={hideCaption ? "sr-only" : ""}>{caption}</caption>
    <thead><tr>{head.map((h, i) => <th key={h} scope="col" className={i ? "num" : ""}>{h}</th>)}</tr></thead>
    <tbody>{rows.map((row, r) => <tr key={r}>{row.map((cell, i) =>
      i === 0 ? <th key={i} scope="row">{cell}</th> : <td key={i} className="num">{cell}</td>)}</tr>)}</tbody>
  </table>;
}
