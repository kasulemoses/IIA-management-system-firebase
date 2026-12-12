"use client";

import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import type { User } from "firebase/auth";
import { memberStatuses, type MemberStatus } from "@/features/members/model";
import { incomeCategories } from "@/features/dashboard/model";
import { paymentMethods } from "@/features/payments/model";
import { expiringWindows, staffReports, type StaffReport } from "@/features/staff-reports/model";
import { formatKampalaDate, formatKampalaDateTime } from "@/lib/format/dates";
import { downloadStaffReport, getReports, getStaffReport } from "./report-actions";
import { Tile, money, number } from "./report-parts";

type Success<T> = T extends { ok: true; value: infer V } ? V : never;
type Catalogue = Success<Awaited<ReturnType<typeof getReports>>>;
type View = Success<Awaited<ReturnType<typeof getStaffReport>>>;
type ViewOf<R extends StaffReport> = Extract<View, { report: R }>;

const day = (iso: string) => formatKampalaDate(iso + "T12:00:00+03:00");

/**
 * Reports for Membership, Finance and Management (questionnaire §11.1), each
 * downloadable for Excel and printable or savable as PDF from the browser.
 */
export function ReportsWorkspace({ user }: { user: User }) {
  const [catalogue, setCatalogue] = useState<Catalogue>();
  const [report, setReport] = useState<StaffReport>();
  const [status, setStatus] = useState<MemberStatus | "all">("all");
  const [days, setDays] = useState<number>(60);
  const [period, setPeriod] = useState<{ from?: string; to?: string }>({});
  const [view, setView] = useState<View>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    void user.getIdToken().then(getReports).then(r => {
      if (!current) return;
      if (r.ok) { setCatalogue(r.value); setError(""); } else setError(r.message);
    }).catch(() => { if (current) setError("Could not load the reports. Try again."); });
    return () => { current = false; };
  }, [user, attempt]);

  if (!catalogue) return <>
    <h1>Reports</h1>
    {error ? <p role="alert">{error} <button onClick={() => setAttempt(a => a + 1)}>Retry</button></p> : <p role="status">Loading reports…</p>}
  </>;

  const chosen = report ?? catalogue.reports[0]?.id;
  if (!chosen) return <><h1>Reports</h1><p>Your account has no reports.</p></>;
  const today = catalogue.today;
  const defaults: Partial<Record<StaffReport, { from: string; to: string }>> = {
    payments: { from: today.slice(0, 8) + "01", to: today },
    events: { from: today.slice(0, 5) + "01-01", to: today.slice(0, 5) + "12-31" },
  };
  const range = { from: period.from ?? defaults[chosen]?.from ?? "", to: period.to ?? defaults[chosen]?.to ?? "" };
  const request = { status, days, ...range };

  function choose(next: StaffReport) {
    setReport(next); setView(undefined); setError(""); setPeriod({});
  }

  async function show(event?: FormEvent) {
    event?.preventDefault();
    setBusy(true); setError("");
    try {
      const r = await getStaffReport(await user.getIdToken(), chosen!, request);
      if (r.ok) setView(r.value); else { setView(undefined); setError(r.message); }
    } catch { setError("Could not prepare the report. Try again."); }
    finally { setBusy(false); }
  }

  async function download() {
    setDownloading(true); setError("");
    try {
      const r = await downloadStaffReport(await user.getIdToken(), chosen!, request);
      if (!r.ok) { setError(r.message); return; }
      const link = document.createElement("a");
      link.href = URL.createObjectURL(new Blob([r.value.csv], { type: "text/csv;charset=utf-8" }));
      link.download = r.value.filename;
      link.click();
      // Revoking at once can cancel the download in Firefox and Safari.
      setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
    } catch { setError("Could not prepare the download. Try again."); }
    finally { setDownloading(false); }
  }

  const current = view?.report === chosen ? view : undefined;

  return <div className="grid gap-6">
    <h1 className="print:hidden">Reports</h1>
    <form onSubmit={e => void show(e)} className="panel grid gap-4 print:hidden" aria-label="Report options">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4 sm:items-end">
        <label className="sm:col-span-2 lg:col-span-1">Report
          <select value={chosen} onChange={e => choose(e.target.value as StaffReport)}>
            {catalogue.reports.map(r => <option key={r.id} value={r.id}>{r.label}</option>)}
          </select>
        </label>
        {chosen === "members" && <label>Status
          <select value={status} onChange={e => { setStatus(e.target.value as MemberStatus | "all"); setView(undefined); }}>
            <option value="all">All members</option>
            {(Object.keys(memberStatuses) as MemberStatus[]).map(s => <option key={s} value={s}>{memberStatuses[s]}</option>)}
          </select>
        </label>}
        {chosen === "expiring" && <label>Look ahead
          <select value={days} onChange={e => { setDays(Number(e.target.value)); setView(undefined); }}>
            {expiringWindows.map(d => <option key={d} value={d}>{d} days</option>)}
          </select>
        </label>}
        {(chosen === "payments" || chosen === "events") && <>
          <label>From<input type="date" required value={range.from} max={range.to || undefined}
            onChange={e => { setPeriod(p => ({ ...p, from: e.target.value })); setView(undefined); }} /></label>
          <label>To<input type="date" required value={range.to} min={range.from || undefined}
            onChange={e => { setPeriod(p => ({ ...p, to: e.target.value })); setView(undefined); }} /></label>
        </>}
      </div>
      <div className="flex flex-wrap gap-3">
        <button className="primary" disabled={busy}>{busy ? "Preparing…" : "Show report"}</button>
        {current && <>
          <button type="button" onClick={() => void download()} disabled={downloading}>{downloading ? "Preparing…" : "Download for Excel (CSV)"}</button>
          <button type="button" onClick={() => window.print()}>Print or save as PDF</button>
        </>}
      </div>
      {chosen !== "events" && <p className="text-sm text-slate-600">Downloads contain personal or financial details and are recorded in the activity log.</p>}
    </form>
    {error && <p role="alert">{error}</p>}
    {current && <ReportBody view={current} />}
  </div>;
}

function ReportBody({ view }: { view: View }) {
  const subtitle = view.report === "members" ? (view.status === "all" ? "All members" : memberStatuses[view.status] + " members")
    : view.report === "expiring" ? `Active members paid through ${day(view.until)} or earlier`
    : `${day(view.from)} to ${day(view.to)}`;
  return <section aria-label={staffReports[view.report].label} className="grid gap-6">
    <header>
      <p className="hidden text-sm font-semibold uppercase tracking-wide text-brand-800 print:block">IIA Uganda</p>
      <h2 className="text-2xl font-semibold">{staffReports[view.report].label}</h2>
      <p className="text-slate-700">{subtitle}</p>
      <p className="text-sm text-slate-600">Prepared {formatKampalaDateTime(view.generatedAt)}</p>
    </header>
    {view.report === "members" && <Members view={view} />}
    {view.report === "expiring" && <Expiring view={view} />}
    {view.report === "payments" && <Payments view={view} />}
    {view.report === "events" && <Events view={view} />}
  </section>;
}

interface Column<T> { label: string; num?: boolean; cell: (row: T) => ReactNode }

/** A table that scrolls sideways on a phone rather than squeezing its columns. */
function DataTable<T>({ caption, columns, rows, keyOf }: { caption: string; columns: Column<T>[]; rows: readonly T[]; keyOf: (row: T) => string }) {
  // Focusable so keyboard users can scroll a wide table sideways on a phone.
  return <div className="overflow-x-auto print:overflow-visible" role="group" aria-label={caption} tabIndex={0}>
    <table className="report-table data min-w-[36rem] print:min-w-0">
      <caption>{caption}</caption>
      <thead><tr>{columns.map(c => <th key={c.label} scope="col" className={c.num ? "num" : ""}>{c.label}</th>)}</tr></thead>
      <tbody>{rows.map(row => <tr key={keyOf(row)}>{columns.map((c, i) => i === 0
        ? <th key={c.label} scope="row">{c.cell(row)}</th>
        : <td key={c.label} className={c.num ? "num" : ""}>{c.cell(row)}</td>)}</tr>)}</tbody>
    </table>
  </div>;
}

function Counts({ caption, head, rows, total }: { caption: string; head: string; rows: readonly { key: string; label: string; count: number }[]; total: number }) {
  const share = (n: number) => total ? `${Math.round(n / total * 100)}%` : "–";
  return <DataTable caption={caption} rows={rows} keyOf={r => r.key} columns={[
    { label: head, cell: r => r.label },
    { label: "Members", num: true, cell: r => number(r.count) },
    { label: "Share", num: true, cell: r => share(r.count) },
  ]} />;
}

function Members({ view }: { view: ViewOf<"members"> }) {
  const s = view.summary;
  if (s.total === 0) return <p>No members match this report.</p>;
  return <>
    <dl className="report-tiles">
      <Tile label="Members" value={number(s.total)} />
      {s.byStatus.filter(r => view.status === "all" || r.key === view.status).map(r => <Tile key={r.key} label={r.label} value={number(r.count)} />)}
      <Tile label="Organisations" value={number(s.organisations.distinct)} note={`${number(s.organisations.notGiven)} without one`} />
    </dl>
    <div className="grid gap-6 lg:grid-cols-2">
      <Counts caption="By category" head="Category" rows={s.byCategory} total={s.total} />
      <Counts caption="Largest organisations" head="Organisation" rows={s.organisations.top} total={s.total} />
    </div>
    <DataTable caption={`Members (${number(s.total)})`} rows={view.members} keyOf={m => m.id} columns={[
      { label: "Name", cell: m => <>{m.name}<span className="block text-sm font-normal text-slate-600">{m.email ?? "No email"}</span></> },
      { label: "Global ID", cell: m => m.globalId ?? "Awaiting" },
      { label: "Status", cell: m => memberStatuses[m.status] },
      { label: "Category", cell: m => m.category || "–" },
      { label: "Organisation", cell: m => m.organisation || "–" },
      { label: "Paid through", cell: m => m.paidThrough ? day(m.paidThrough) : "–" },
    ]} />
  </>;
}

function Expiring({ view }: { view: ViewOf<"expiring"> }) {
  const columns: Column<ViewOf<"expiring">["expiring"][number]>[] = [
    { label: "Name", cell: m => m.name },
    { label: "Global ID", cell: m => m.globalId ?? "Awaiting" },
    { label: "Paid through", cell: m => day(m.paidThrough!) },
    { label: "Contact", cell: m => <>{m.email ?? "No email"}<span className="block text-sm text-slate-600">{m.phone || "No phone"}</span></> },
  ];
  return <>
    <dl className="report-tiles">
      <Tile label={`Expiring in ${view.days} days`} value={number(view.expiring.length)} />
      <Tile label="Past their paid-through date" value={number(view.overdue.length)} note="Still recorded as active" />
      <Tile label="No paid-through date" value={number(view.noDate)} note="Active members to check" />
    </dl>
    {view.overdue.length > 0 && <DataTable caption="Past their paid-through date" rows={view.overdue} keyOf={m => m.id} columns={columns} />}
    {view.expiring.length > 0
      ? <DataTable caption={`Expiring by ${day(view.until)}`} rows={view.expiring} keyOf={m => m.id} columns={columns} />
      : <p>No active members expire by {day(view.until)}.</p>}
  </>;
}

function Payments({ view }: { view: ViewOf<"payments"> }) {
  const s = view.summary;
  if (s.count === 0) return <p>No payments were approved in this period.</p>;
  const amounts = (caption: string, head: string, rows: readonly { key: string; label: string; count: number; amountUgx: number }[]) => <DataTable caption={caption} rows={rows} keyOf={r => r.key} columns={[
    { label: head, cell: r => r.label },
    { label: "Payments", num: true, cell: r => number(r.count) },
    { label: "Amount", num: true, cell: r => money(r.amountUgx) },
  ]} />;
  return <>
    <dl className="report-tiles money">
      <Tile label="Received" value={money(s.totalUgx)} note={`${number(s.count)} ${s.count === 1 ? "payment" : "payments"}`} />
    </dl>
    <div className="grid gap-6 lg:grid-cols-2">
      {amounts("By category", "Category", s.byCategory)}
      {amounts("By payment method", "Method", s.byMethod)}
    </div>
    {amounts("By month", "Month", s.byMonth)}
    <DataTable caption="Receipts" rows={view.payments} keyOf={p => p.receiptNumber} columns={[
      { label: "Receipt", cell: p => <><span className="font-mono">{p.receiptNumber}</span><span className="block text-sm font-normal text-slate-600">{formatKampalaDateTime(p.issuedAt)}</span></> },
      { label: "Received from", cell: p => <>{p.receivedFrom}<span className="block text-sm text-slate-600">{p.invoiceNumber} · {incomeCategories[p.category]}</span></> },
      { label: "Method", cell: p => <>{paymentMethods[p.method] ?? p.method}<span className="block text-sm text-slate-600">{p.reference}</span></> },
      { label: "Amount", num: true, cell: p => money(p.amountUgx) },
    ]} />
    <p className="text-sm text-slate-600">Payments are listed by the date they were approved and the receipt issued.</p>
  </>;
}

function Events({ view }: { view: ViewOf<"events"> }) {
  if (view.events.length === 0) return <p>No published events start in this period.</p>;
  const sum = (pick: (e: ViewOf<"events">["events"][number]) => number) => view.events.reduce((total, e) => total + pick(e), 0);
  return <>
    <dl className="report-tiles">
      <Tile label="Events" value={number(view.events.length)} />
      <Tile label="Registrations" value={number(sum(e => e.registered))} />
      <Tile label="Checked in" value={number(sum(e => e.checkedIn))} />
      <Tile label="Awaiting payment" value={number(sum(e => e.unpaid))} />
      {view.withIncome && <Tile label="Received" value={money(sum(e => e.receivedUgx ?? 0))} />}
    </dl>
    <DataTable caption="Events in this period" rows={view.events} keyOf={e => e.slug} columns={[
      { label: "Event", cell: e => <>{e.title}<span className="block text-sm font-normal text-slate-600">{formatKampalaDateTime(e.startsAt)}</span></> },
      { label: "Registered", num: true, cell: e => e.capacity === null ? number(e.registered) : `${number(e.registered)} / ${number(e.capacity)}` },
      { label: "Checked in", num: true, cell: e => number(e.checkedIn) },
      { label: "Paid", num: true, cell: e => number(e.paid) },
      { label: "Awaiting payment", num: true, cell: e => number(e.unpaid) },
      ...(view.withIncome ? [{ label: "Received", num: true, cell: (e: ViewOf<"events">["events"][number]) => money(e.receivedUgx ?? 0) }] : []),
    ]} />
    <p className="text-sm text-slate-600">Withdrawn events are not included.</p>
  </>;
}
