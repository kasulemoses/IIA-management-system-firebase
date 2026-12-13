import { parse } from "csv-parse/sync";
import { WorkflowError } from "../../lib/staff/error.ts";
import { normaliseReference, paymentLimits } from "../payments/model.ts";
export { matchLabels, statementSources, type StatementSource } from "./labels.ts";

/**
 * Statement reconciliation (§2): Finance exports MTN, Airtel and bank
 * statements to CSV, and each incoming line is matched to an invoice.
 */

/**
 * Header names recognised for each field, compared without case, spaces or
 * punctuation. The real exports have not been seen yet (assumed), so common
 * names from MTN, Airtel and bank exports are all accepted.
 */
export const columnAliases = {
  date: ["date", "transaction date", "txn date", "value date", "posting date", "date time", "date/time", "transaction date/time", "trans date"],
  reference: ["transaction id", "txn id", "transaction reference", "reference", "ref", "reference number", "ref no", "external transaction id",
    "financial transaction id", "receipt number", "bank reference", "cheque/ref no", "id"],
  amount: ["amount", "amount ugx", "amount (ugx)", "credit", "credit amount", "credits", "deposit", "deposits", "money in", "paid in"],
  debit: ["debit", "debit amount", "debits", "withdrawal", "withdrawals", "money out", "paid out"],
  payer: ["from", "from name", "sender", "sender name", "payer", "payer name", "name", "customer name", "counterparty", "from account name"],
  details: ["narration", "narrative", "description", "details", "message", "note", "notes", "remarks", "particulars", "transaction details", "reason"],
} as const;
export type StatementField = keyof typeof columnAliases;
const required: StatementField[] = ["date", "reference", "amount"];
const headerKey = (h: string) => h.toLowerCase().replace(/[^a-z0-9/]+/g, " ").trim();

export const statementLimits = { bytes: 2_000_000, rows: 5_000 } as const;

export interface StatementLine {
  /** Line number in the file (the header and any summary lines above it count), as a spreadsheet shows it. */
  row: number;
  paidOn: string;
  reference: string;
  amountUgx: number;
  payer: string;
  details: string;
  /** An invoice number quoted in the reference or details, if any. */
  quotedInvoice: string | null;
}
export type LineProblem = "bad_date" | "future_date" | "bad_amount" | "bad_reference" | "repeated_in_file";
export const lineProblems: Record<LineProblem, string> = {
  bad_date: "The date could not be read",
  future_date: "The date is in the future",
  bad_amount: "The amount could not be read",
  bad_reference: "The transaction reference is missing, too long or has unusual characters",
  repeated_in_file: "The same transaction appears earlier in the file",
};
export interface Statement {
  lines: StatementLine[];
  problems: { row: number; problem: LineProblem; text: string }[];
  /** Outgoing lines (debits, charges, negative amounts) are left out. */
  outgoing: number;
  period: { from: string; to: string } | null;
}

const months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const iso = (y: number, m: number, d: number) => {
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d
    ? date.toISOString().slice(0, 10) : null;
};

/**
 * Reads a statement date. Ugandan exports put the day first (assumed), so
 * 03/04/2027 is 3 April. A time after the date is ignored.
 */
export function readStatementDate(value: string): string | null {
  const text = value.trim().split(/[ T]/)[0];
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text);
  if (m) return iso(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(text);
  if (m) return iso(+m[3], +m[2], +m[1]);
  m = /^(\d{1,2})[\s-]([A-Za-z]{3})[a-z]*[\s,-]*(\d{4})$/.exec(value.trim().replace(/\s+\d{1,2}:\d{2}.*$/, ""));
  if (m && months.includes(m[2].toLowerCase())) return iso(+m[3], months.indexOf(m[2].toLowerCase()) + 1, +m[1]);
  return null;
}

/**
 * Reads an amount such as "450,000", "UGX 450000.00" or "(1,500)". Returns
 * whole shillings, negative for money out, or null when unreadable or when
 * it has cents (Uganda shillings have none).
 */
export function readAmount(value: string): number | null {
  let text = value.trim().replace(/ugx|ush|shs?\.?/gi, "").replace(/[\s,]/g, "");
  if (!text) return null;
  let sign = 1;
  if (/^\(.*\)$/.test(text)) { sign = -1; text = text.slice(1, -1); }
  if (text.startsWith("-")) { sign = -1; text = text.slice(1); } else if (text.startsWith("+")) text = text.slice(1);
  if (/[cC][rR]$/.test(text)) text = text.slice(0, -2);
  else if (/[dD][rR]$/.test(text)) { sign = -1; text = text.slice(0, -2); }
  const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(text);
  if (!m || (m[2] && Number(m[2]) !== 0)) return null;
  return sign * Number(m[1]);
}

/** The first invoice number quoted in free text, written as INV-2027-000042, INV2027000042 or inv 2027 000042. */
export function quotedInvoiceNumber(text: string): string | null {
  const m = /\bINV[\s-]?(\d{4})[\s-]?(\d{6})\b/i.exec(text);
  return m ? `INV-${m[1]}-${m[2]}` : null;
}

export function readStatement(csv: string, today: string): Statement {
  if (typeof csv !== "string" || !csv.trim()) throw new WorkflowError("Choose a statement CSV file.");
  if (csv.length > statementLimits.bytes) throw new WorkflowError("The statement is too large. Export a shorter period (up to 2 MB).");
  let parsed: { record: string[]; info: { lines: number } }[];
  try {
    parsed = parse(csv, { bom: true, skip_empty_lines: true, relax_column_count: true, trim: true, info: true }) as unknown as typeof parsed;
  } catch {
    throw new WorkflowError("The CSV is malformed. Check quoted fields and export it again.");
  }
  const records = parsed.map(p => p.record);
  // Some exports put an account summary above the table: the header is the first row naming a date, reference and amount.
  const headerAt = records.slice(0, 20).findIndex(r => findColumns(r.map(headerKey)) !== null);
  if (headerAt === -1) {
    throw new WorkflowError("Could not find the date, transaction reference and amount columns. " +
      "Export the statement with a header row, or rename the columns to date, reference and amount.");
  }
  const columns = findColumns(records[headerAt].map(headerKey))!;
  const body = records.slice(headerAt + 1);
  if (body.length > statementLimits.rows) throw new WorkflowError(`The statement has more than ${statementLimits.rows.toLocaleString("en-UG")} lines. Export a shorter period.`);

  const lines: StatementLine[] = [];
  const problems: Statement["problems"] = [];
  const seen = new Set<string>();
  let outgoing = 0;
  body.forEach((values, index) => {
    const row = parsed[headerAt + 1 + index].info.lines;
    const get = (field: StatementField) => { const at = columns[field]; return at === undefined ? "" : String(values[at] ?? "").trim(); };
    const text = values.join(" ").slice(0, 80);
    const credit = readAmount(get("amount"));
    const debit = get("debit") ? readAmount(get("debit")) : null;
    // Money out: a negative amount, or a debit with no credit.
    if ((credit !== null && credit < 0) || (!get("amount") && debit) || (credit === 0 && debit)) { outgoing++; return; }
    if (!get("date") && !get("reference") && !get("amount")) return; // a totals or blank line
    const problem = (p: LineProblem) => problems.push({ row, problem: p, text });
    const paidOn = readStatementDate(get("date"));
    if (!paidOn) return problem("bad_date");
    if (paidOn > today) return problem("future_date");
    if (credit === null || credit < 1 || credit > paymentLimits.maxAmountUgx) return problem("bad_amount");
    const reference = get("reference");
    if (!reference || reference.length > paymentLimits.reference || !/^[A-Za-z0-9 ./_-]+$/.test(reference)) return problem("bad_reference");
    const key = normaliseReference(reference);
    if (seen.has(key)) return problem("repeated_in_file");
    seen.add(key);
    const details = get("details").slice(0, 300);
    lines.push({
      row, paidOn, reference, amountUgx: credit, payer: get("payer").slice(0, 120), details,
      quotedInvoice: quotedInvoiceNumber(`${reference} ${details}`),
    });
  });
  const dates = lines.map(l => l.paidOn).sort();
  return { lines, problems, outgoing, period: dates.length ? { from: dates[0], to: dates.at(-1)! } : null };
}

function findColumns(headers: string[]): Partial<Record<StatementField, number>> | null {
  const found: Partial<Record<StatementField, number>> = {};
  for (const field of Object.keys(columnAliases) as StatementField[]) {
    // Aliases are listed most specific first, so "transaction id" wins over a bare "id".
    for (const alias of columnAliases[field]) {
      const at = headers.findIndex((h, i) => h === alias && !Object.values(found).includes(i));
      if (at !== -1) { found[field] = at; break; }
    }
  }
  return required.every(f => found[f] !== undefined) ? found : null;
}

/** How a statement line stands against the invoices and payments already recorded. */
export type LineMatch =
  | { kind: "recorded"; invoiceNumber: string; amountDiffers: boolean }
  | { kind: "match"; invoiceNumber: string; billTo: string }
  | { kind: "suggested"; invoiceNumber: string; billTo: string }
  | { kind: "check"; invoiceNumber: string; billTo: string; reason: string }
  | { kind: "unmatched" };


export interface OpenInvoice { number: string; status: "unpaid" | "paid" | "cancelled"; totalUgx: number; billTo: string; pending: boolean }

/** Words too common in names and narrations to tell payers apart. */
const commonWords = new Set([
  "the", "and", "for", "from", "ltd", "limited", "company", "group", "uganda", "kampala", "services", "consult", "consulting",
  "deposit", "cash", "payment", "paid", "pay", "transfer", "eft", "rtgs", "mobile", "money", "momo", "mtn", "airtel", "bank",
  "ugx", "member", "membership", "subscription", "fee", "fees", "invoice", "iia", "institute", "internal", "auditors", "audit",
  "mr", "mrs", "ms", "dr",
]);
const words = (text: string) => new Set(text.toLowerCase().split(/[^a-z]+/).filter(w => w.length > 2 && !commonWords.has(w)));

/**
 * Matches one line. `recorded` is the payment already recorded with this
 * reference, `quoted` the invoice the line names, and `unpaid` every unpaid
 * invoice, used when the line names none.
 */
export function matchLine(
  line: StatementLine,
  recorded: { invoiceNumber: string; amountUgx: number } | null,
  quoted: OpenInvoice | null,
  unpaid: readonly OpenInvoice[],
): LineMatch {
  if (recorded) return { kind: "recorded", invoiceNumber: recorded.invoiceNumber, amountDiffers: recorded.amountUgx !== line.amountUgx };
  if (line.quotedInvoice) {
    if (!quoted) return { kind: "unmatched" };
    const { number: invoiceNumber, billTo } = quoted;
    if (quoted.status === "paid") return { kind: "check", invoiceNumber, billTo, reason: "The invoice is already paid" };
    if (quoted.status === "cancelled") return { kind: "check", invoiceNumber, billTo, reason: "The invoice is cancelled" };
    if (quoted.pending) return { kind: "check", invoiceNumber, billTo, reason: "Another payment for this invoice is awaiting approval" };
    if (quoted.totalUgx !== line.amountUgx) return { kind: "check", invoiceNumber, billTo, reason: `The invoice total is UGX ${quoted.totalUgx.toLocaleString("en-UG")}` };
    return { kind: "match", invoiceNumber, billTo };
  }
  // No invoice quoted: suggest the one unpaid invoice of this amount whose name shares a distinctive word with the payer.
  const payer = words(`${line.payer} ${line.details}`);
  const candidates = unpaid.filter(i => !i.pending && i.totalUgx === line.amountUgx && [...words(i.billTo)].some(w => payer.has(w)));
  return candidates.length === 1 ? { kind: "suggested", invoiceNumber: candidates[0].number, billTo: candidates[0].billTo } : { kind: "unmatched" };
}
