import { formatUgx } from "@/features/events/event-time";

/** Shared building blocks for staff reports and the overview. */
export const number = (value: number) => value.toLocaleString("en-UG");
/** Report totals say "UGX 0" rather than the ticket wording "Free". */
export const money = (amount: number) => amount === 0 ? "UGX 0" : formatUgx(amount);

export function Tile({ label, value, note }: { label: string; value: string; note?: string }) {
  return <div className="report-tile">
    <dt>{label}</dt>
    <dd className="report-value">{value}</dd>
    {note && <dd className="report-note">{note}</dd>}
  </div>;
}

export function Table({ caption, head, rows, hideCaption = false }: { caption: string; head: string[]; rows: string[][]; hideCaption?: boolean }) {
  return <table className="report-table">
    <caption className={hideCaption ? "sr-only" : ""}>{caption}</caption>
    <thead><tr>{head.map((h, i) => <th key={h} scope="col" className={i ? "num" : ""}>{h}</th>)}</tr></thead>
    <tbody>{rows.map((row, r) => <tr key={r}>{row.map((cell, i) =>
      i === 0 ? <th key={i} scope="row">{cell}</th> : <td key={i} className="num">{cell}</td>)}</tr>)}</tbody>
  </table>;
}
