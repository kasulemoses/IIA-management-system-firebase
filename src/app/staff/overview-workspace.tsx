"use client";

import { useEffect, useState, type ReactNode } from "react";
import type { User } from "firebase/auth";
import { incomeCategories } from "@/features/dashboard/model";
import { formatEventSchedule } from "@/features/events/event-time";
import { memberStatuses } from "@/features/members/model";
import { paymentMethods } from "@/features/payments/model";
import { formatKampalaDate, formatKampalaDateTime } from "@/lib/format/dates";
import { getOverview } from "./overview-actions";
import { Table, Tile, money, number } from "./report-parts";

type Overview = Extract<Awaited<ReturnType<typeof getOverview>>, { ok: true }>["value"];
type Destination = "members" | "applications" | "payments" | "registrations" | "activity";

const plural = (n: number, one: string, many: string) => `${number(n)} ${n === 1 ? one : many}`;

/**
 * The first screen staff see: the figures and waiting work their roles allow
 * (questionnaire §11). `open` switches to another workspace when it is available.
 */
export function OverviewWorkspace({ user, open }: { user: User; open: (to: Destination) => (() => void) | null }) {
  const [view, setView] = useState<Overview>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(true);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    void user.getIdToken().then(getOverview).then(r => {
      if (!current) return;
      if (r.ok) { setView(r.value); setError(""); } else setError(r.message);
    }).catch(() => { if (current) setError("Could not load the overview. Try again."); })
      .finally(() => { if (current) setBusy(false); });
    return () => { current = false; };
  }, [user, attempt]);

  const refresh = () => { setBusy(true); setAttempt(a => a + 1); };

  return <div className="grid gap-10">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1>Overview</h1>
        {view && <p className="text-sm text-slate-600">As at {formatKampalaDateTime(view.generatedAt)}</p>}
      </div>
      <button onClick={refresh} disabled={busy} className="print:hidden">Refresh</button>
    </div>
    {error && <p role="alert">{error} <button onClick={refresh} disabled={busy}>Retry</button></p>}
    {busy && !view && <p role="status">Loading the overview…</p>}
    {view && <>
      {view.members && <Members data={view.members} open={open("members")} openApplications={open("applications")} />}
      {(view.payments || view.income) && <Finance payments={view.payments} income={view.income} today={view.today} open={open("payments")} />}
      {view.events && <Events events={view.events} open={open("registrations")} />}
      {view.activity && <Activity entries={view.activity} open={open("activity")} />}
    </>}
  </div>;
}

function Section({ id, title, action, children }: { id: string; title: string; action?: ReactNode; children: ReactNode }) {
  return <section aria-labelledby={id} className="grid gap-4">
    <div className="flex flex-wrap items-baseline justify-between gap-3 border-b border-slate-200 pb-2">
      <h2 id={id} className="text-xl font-semibold">{title}</h2>
      {action}
    </div>
    {children}
  </section>;
}

function OpenButton({ label, onClick }: { label: string; onClick: (() => void) | null }) {
  return onClick ? <button className="text-sm print:hidden" onClick={onClick}>{label}</button> : null;
}

function Members({ data, open, openApplications }: {
  data: NonNullable<Overview["members"]>; open: (() => void) | null; openApplications: (() => void) | null;
}) {
  const waiting = [
    data.toReview !== null && { label: "Import rows to review", value: data.toReview },
    data.toApprove !== null && { label: "Corrections awaiting approval", value: data.toApprove },
    data.profileChanges !== null && { label: "Profile changes to review", value: data.profileChanges },
  ].filter(Boolean) as { label: string; value: number }[];
  const applications = [
    data.applications.toReview !== null && { label: "Applications to review", value: data.applications.toReview },
    data.applications.toDecide !== null && { label: "Applications awaiting approval", value: data.applications.toDecide },
    { label: "Returned to applicants", value: data.applications.returned },
  ].filter(Boolean) as { label: string; value: number }[];
  return <Section id="overview-members" title="Membership" action={<OpenButton label="Open Members" onClick={open} />}>
    <dl className="report-tiles" aria-label="Members by status">
      <Tile label="All members" value={number(data.total)} />
      {(Object.keys(memberStatuses) as (keyof typeof memberStatuses)[]).map(status =>
        <Tile key={status} label={memberStatuses[status]} value={number(data.byStatus[status])} />)}
    </dl>
    <dl className="report-tiles" aria-label="Membership follow-up">
      <Tile label="Expiring soon" value={number(data.expiringSoon)}
        note={`Active members paid through ${formatKampalaDate(data.expiringUntil + "T12:00:00+03:00")} or earlier`} />
      {waiting.map(w => <Tile key={w.label} label={w.label} value={number(w.value)} />)}
    </dl>
    <div className="flex flex-wrap items-baseline justify-between gap-3">
      <h3 className="font-semibold">Membership applications</h3>
      <OpenButton label="Open Applications" onClick={openApplications} />
    </div>
    <dl className="report-tiles" aria-label="Membership applications">
      {applications.map(w => <Tile key={w.label} label={w.label} value={number(w.value)} />)}
    </dl>
  </Section>;
}

function Finance({ payments, income, today, open }: {
  payments: Overview["payments"]; income: Overview["income"]; today: string; open: (() => void) | null;
}) {
  const month = new Date(today + "T12:00:00+03:00").toLocaleString("en-UG", { month: "long", timeZone: "Africa/Kampala" });
  return <Section id="overview-finance" title="Payments and income" action={<OpenButton label="Open Payments" onClick={open} />}>
    {payments && <dl className="report-tiles" aria-label="Payments">
      <Tile label="Awaiting approval" value={number(payments.awaitingApproval)}
        note={payments.flagged ? `${number(payments.flagged)} flagged with a problem` : undefined} />
    </dl>}
    {income && <>
      <dl className="report-tiles money" aria-label="Confirmed income">
        <Tile label="Confirmed today" value={money(income.today.totalUgx)} note={plural(income.today.count, "payment", "payments")} />
        <Tile label={`Confirmed in ${month}`} value={money(income.month.totalUgx)} note={plural(income.month.count, "payment", "payments")} />
        <Tile label={`Confirmed in ${today.slice(0, 4)}`} value={money(income.year.totalUgx)} note={plural(income.year.count, "payment", "payments")} />
      </dl>
      {income.year.count === 0
        ? <p>No payments have been confirmed this year.</p>
        : <div className="grid gap-6 lg:grid-cols-2">
          <Table caption="This year by category" head={["Category", "Amount"]}
            rows={income.byCategory.map(c => [incomeCategories[c.category], money(c.amountUgx)])} />
          <Table caption="This year by payment method" head={["Method", "Amount"]}
            rows={income.byMethod.map(m => [paymentMethods[m.method] ?? m.method, money(m.amountUgx)])} />
        </div>}
      <p className="text-sm text-slate-600">Income counts each payment on the day it was approved. Imported ERP history is not included.</p>
    </>}
  </Section>;
}

function Events({ events, open }: { events: NonNullable<Overview["events"]>; open: (() => void) | null }) {
  return <Section id="overview-events" title="Upcoming events" action={<OpenButton label="Open Registrations" onClick={open} />}>
    {events.length === 0
      ? <p>No published events are coming up.</p>
      : <ul className="grid gap-3" aria-label="Upcoming events">{events.map(e => {
        const full = e.placesLeft === 0;
        return <li key={e.slug} className="report-tile flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
          <div className="min-w-0">
            <p className="break-words font-semibold text-slate-900">{e.title}</p>
            <p className="text-sm text-slate-600">{formatEventSchedule(new Date(e.startsAt), new Date(e.endsAt))}</p>
          </div>
          <p className="tabular-nums sm:text-right">
            <span className="block font-semibold">{plural(e.registered, "registration", "registrations")}</span>
            <span className={`block text-sm ${full ? "font-semibold text-amber-800" : "text-slate-600"}`}>
              {e.placesLeft === null ? "No capacity limit" : full ? `Full (capacity ${number(e.capacity!)})` : `${number(e.placesLeft)} of ${number(e.capacity!)} places left`}
            </span>
          </p>
        </li>;
      })}</ul>}
  </Section>;
}

function Activity({ entries, open }: { entries: NonNullable<Overview["activity"]>; open: (() => void) | null }) {
  return <Section id="overview-activity" title="Recent activity" action={<OpenButton label="Open Activity" onClick={open} />}>
    {entries.length === 0
      ? <p>No staff activity has been recorded yet.</p>
      : <ul className="panel divide-y divide-slate-200" aria-label="Recent activity">{entries.map(a =>
        <li key={a.id} className="break-words py-2.5">
          {a.summary}
          <span className="block text-sm text-slate-600">{a.actor} · {formatKampalaDateTime(a.at)}</span>
        </li>)}</ul>}
  </Section>;
}
