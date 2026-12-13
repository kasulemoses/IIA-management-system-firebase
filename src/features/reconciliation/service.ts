import "server-only";
import { createHash } from "node:crypto";
import type { DocumentReference, DocumentSnapshot } from "firebase-admin/firestore";
import { kampalaToday } from "../../lib/format/dates.ts";
import { recordActivity } from "../../lib/staff/activity.ts";
import { staffContext, type StaffContext } from "../../lib/staff/context.ts";
import { WorkflowError } from "../../lib/staff/error.ts";
import { permissionsOf } from "../access/model.ts";
import { readStaffRecord } from "../access/store.ts";
import { formatUgx } from "../events/event-time.ts";
import { normaliseReference, paymentFlags, validateInvoiceNumber, type PaymentDecision, type PaymentFlag } from "../payments/model.ts";
import { recordPaymentAs } from "../payments/service.ts";
import {
  lineProblems, matchLine, readStatement, statementSources,
  type LineMatch, type LineProblem, type OpenInvoice, type StatementLine, type StatementSource,
} from "./model.ts";

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
/** Bounds on records read for one preview; well above IIA Uganda's volumes. */
const maxRead = 3_000;
/** Payments recorded from one statement in one go. */
export const maxPicks = 200;

async function financeOfficer(token: string) {
  const ctx = await staffContext(token);
  if (!permissionsOf(readStaffRecord(await ctx.access.get()), new Date()).has("payments.record")) {
    throw new WorkflowError("Finance officer access is required to reconcile statements.");
  }
  return ctx;
}

function readSource(value: unknown): StatementSource {
  if (typeof value !== "string" || !Object.hasOwn(statementSources, value)) throw new WorkflowError("Choose the kind of statement.");
  return value as StatementSource;
}

async function getAll(ctx: StaffContext, refs: DocumentReference[]): Promise<DocumentSnapshot[]> {
  const out: DocumentSnapshot[] = [];
  for (let i = 0; i < refs.length; i += 300) out.push(...(refs.length ? await ctx.db.getAll(...refs.slice(i, i + 300)) : []));
  return out;
}

const billToOf = (doc: DocumentSnapshot) => String(doc.get("billTo.organisation") || doc.get("billTo.name") || "");
const openInvoice = (doc: DocumentSnapshot, pending: Set<string>): OpenInvoice => ({
  number: doc.id, status: doc.get("status"), totalUgx: Number(doc.get("totalUgx")), billTo: billToOf(doc), pending: pending.has(doc.id),
});

export interface ReconciledLine extends StatementLine { match: LineMatch }
export interface Reconciliation {
  source: StatementSource;
  period: { from: string; to: string } | null;
  outgoing: number;
  lines: ReconciledLine[];
  problems: { row: number; problem: LineProblem; message: string; text: string }[];
  /** Payments recorded for this method within the statement's period that the statement does not show. */
  notOnStatement: { invoiceNumber: string; reference: string; amountUgx: number; paidOn: string; status: PaymentDecision }[];
}

/** Reads a statement and matches every incoming line, without changing anything. */
export async function reconcileStatement(token: string, sourceInput: string, csv: string): Promise<Reconciliation> {
  const ctx = await financeOfficer(token);
  const source = readSource(sourceInput);
  const statement = readStatement(csv, kampalaToday());
  const { lines } = statement;

  const locks = await getAll(ctx, lines.map(l => ctx.db.doc(`paymentReferences/${sha256(source + "\0" + normaliseReference(l.reference))}`)));
  const recordedPayments = await getAll(ctx, locks.filter(l => l.exists).map(l => ctx.db.doc(`payments/${l.get("paymentId")}`)));
  const paymentById = new Map(recordedPayments.filter(p => p.exists).map(p => [p.id, p]));
  const quotedNumbers = [...new Set(lines.map(l => l.quotedInvoice).filter((n): n is string => Boolean(n)))];
  const [quotedDocs, unpaidDocs, pendingDocs, methodPayments] = await Promise.all([
    getAll(ctx, quotedNumbers.map(n => ctx.db.doc(`invoices/${n}`))),
    ctx.db.collection("invoices").where("status", "==", "unpaid").select("status", "totalUgx", "billTo").limit(maxRead).get(),
    ctx.db.collection("payments").where("status", "==", "pending").select("invoiceNumber").limit(maxRead).get(),
    statement.period
      ? ctx.db.collection("payments").where("paidOn", ">=", statement.period.from).where("paidOn", "<=", statement.period.to)
        .select("method", "reference", "invoiceNumber", "amountUgx", "paidOn", "status").limit(maxRead).get()
      : null,
  ]);
  const pending = new Set(pendingDocs.docs.map(d => String(d.get("invoiceNumber"))));
  const quoted = new Map(quotedDocs.filter(d => d.exists).map(d => [d.id, openInvoice(d, pending)]));
  const unpaid = unpaidDocs.docs.map(d => openInvoice(d, pending));

  const reconciled = lines.map((line, i): ReconciledLine => {
    const lock = locks[i];
    const payment = lock.exists ? paymentById.get(lock.get("paymentId")) : undefined;
    const recorded = lock.exists ? {
      invoiceNumber: String(lock.get("invoiceNumber")),
      amountUgx: payment ? Number(payment.get("amountUgx")) : line.amountUgx,
    } : null;
    return { ...line, match: matchLine(line, recorded, line.quotedInvoice ? quoted.get(line.quotedInvoice) ?? null : null, unpaid) };
  });

  const onStatement = new Set(lines.map(l => normaliseReference(l.reference)));
  const notOnStatement = (methodPayments?.docs ?? [])
    .filter(p => p.get("method") === source && p.get("status") !== "rejected" && !onStatement.has(normaliseReference(String(p.get("reference")))))
    .map(p => ({
      invoiceNumber: String(p.get("invoiceNumber")), reference: String(p.get("reference")), amountUgx: Number(p.get("amountUgx")),
      paidOn: String(p.get("paidOn")), status: p.get("status") as PaymentDecision,
    }))
    .sort((a, b) => a.paidOn.localeCompare(b.paidOn));

  return {
    source, period: statement.period, outgoing: statement.outgoing, lines: reconciled, notOnStatement,
    problems: statement.problems.map(p => ({ ...p, message: lineProblems[p.problem] })),
  };
}

export type RecordOutcome =
  | { row: number; ok: true; invoiceNumber: string; flags: string[] }
  | { row: number; ok: false; message: string };

/**
 * Records the chosen statement lines as payments against the chosen
 * invoices. The statement is read again here, so amounts, dates and
 * references come from the file, not the browser. Each payment still needs
 * Management's approval.
 */
export async function recordStatementLines(token: string, sourceInput: string, csv: string, picks: { row: number; invoiceNumber: string }[]) {
  const ctx = await financeOfficer(token);
  const source = readSource(sourceInput);
  if (!Array.isArray(picks) || picks.length === 0) throw new WorkflowError("Tick at least one line to record.");
  if (picks.length > maxPicks) throw new WorkflowError(`Record up to ${maxPicks} lines at a time.`);
  const statement = readStatement(csv, kampalaToday());
  const byRow = new Map(statement.lines.map(l => [l.row, l]));
  const rows = new Set<number>();

  const outcomes: RecordOutcome[] = [];
  for (const pick of picks) {
    const row = Number(pick?.row);
    const line = byRow.get(row);
    if (!line || rows.has(row)) { outcomes.push({ row, ok: false, message: "That line is not in the statement." }); continue; }
    rows.add(row);
    try {
      const invoiceNumber = validateInvoiceNumber(pick.invoiceNumber);
      const { flags } = await recordPaymentAs(ctx, {
        invoiceNumber, method: source, reference: line.reference, amountUgx: line.amountUgx, paidOn: line.paidOn,
        notes: `From ${statementSources[source]}, line ${row}${line.payer ? `, paid by ${line.payer}` : ""}.`.slice(0, 500),
      });
      outcomes.push({ row, ok: true, invoiceNumber, flags: flags.map((f: PaymentFlag) => paymentFlags[f]) });
    } catch (error) {
      if (!(error instanceof WorkflowError)) throw error;
      outcomes.push({ row, ok: false, message: error.message });
    }
  }

  const recorded = outcomes.filter(o => o.ok);
  if (recorded.length) {
    const total = recorded.reduce((sum, o) => sum + byRow.get(o.row)!.amountUgx, 0);
    await ctx.db.runTransaction(async tx => {
      recordActivity(tx, ctx.db, ctx.actor, {
        area: "payments", action: "statement.reconcile", target: source,
        summary: `Recorded ${recorded.length} ${recorded.length === 1 ? "payment" : "payments"} totalling ${formatUgx(total)} from a ${statementSources[source]}` +
          (statement.period ? ` (${statement.period.from} to ${statement.period.to})` : ""),
      });
    });
  }
  return outcomes;
}
