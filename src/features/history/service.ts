import "server-only";
import { createHash } from "node:crypto";
import { FieldValue, type DocumentSnapshot, type Firestore } from "firebase-admin/firestore";
import { staffContext } from "../../lib/staff/context.ts";
import { recordActivity } from "../../lib/staff/activity.ts";
import { WorkflowError } from "../../lib/staff/error.ts";
import { requirePermission, type Permission } from "../access/model.ts";
import { readStaffRecord } from "../access/store.ts";
import {
  historyKinds, historyLimits, matchKeys, readHistoryRows, sameHistory,
  type AttendanceHistory, type HistoryKind, type HistoryRow, type PaymentHistory,
} from "./model.ts";

const chunkSize = 250;
const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

/** Where each kind is stored, and who may import it: Finance for payments, Membership for attendance. */
const settings: Record<HistoryKind, { collection: string; permission: Permission; denied: string; area: "payments" | "members" }> = {
  payments: { collection: "erpPayments", permission: "payments.record", denied: "Finance officer access is required.", area: "payments" },
  attendance: { collection: "pastAttendance", permission: "members.manage", denied: "Membership officer access is required.", area: "members" },
};

function requireKind(kind: unknown): HistoryKind {
  if (typeof kind !== "string" || !Object.hasOwn(historyKinds, kind)) throw new WorkflowError("Choose what to import.");
  return kind as HistoryKind;
}

async function importerContext(token: string, kind: HistoryKind) {
  const ctx = await staffContext(token);
  requirePermission(readStaffRecord(await ctx.access.get()), settings[kind].permission, new Date(), settings[kind].denied);
  return ctx;
}

function fileData(kind: HistoryKind, csv: string) {
  if (typeof csv !== "string" || Buffer.byteLength(csv) > historyLimits.bytes) throw new WorkflowError("Upload a CSV of up to 2 MiB.");
  const rows = readHistoryRows(kind, csv);
  if (!rows.length || rows.length > historyLimits.rows) throw new WorkflowError("Use a file with 1 to 5,000 data rows.");
  return { id: sha256(kind + "\0" + csv), kind, rows };
}

type Decision = "new" | "existing" | "problem";

/** Compares clean rows with what is already stored. Rows already found to have problems are not looked up. */
function judge(row: HistoryRow, stored: DocumentSnapshot | undefined): { decision: Decision; issues: string[] } {
  if (row.issues.length) return { decision: "problem", issues: row.issues };
  if (!stored?.exists) return { decision: "new", issues: [] };
  return sameHistory(stored.data()!, row.record) ? { decision: "existing", issues: [] } : { decision: "problem", issues: ["differs_from_earlier_import"] };
}

async function readStored(db: Firestore, kind: HistoryKind, rows: HistoryRow[], read = (refs: FirebaseFirestore.DocumentReference[]) => db.getAll(...refs)) {
  const clean = rows.filter(r => !r.issues.length);
  const snapshots = clean.length ? await read(clean.map(r => db.doc(`${settings[kind].collection}/${r.key}`))) : [];
  return new Map(clean.map((r, i) => [r.row, snapshots[i]]));
}

/** Whether each new row will be linked to someone in the member register now. Unlinked rows are kept and link when the member is added. */
async function countUnmatched(db: Firestore, rows: HistoryRow[]) {
  const refs = rows.map(r => {
    const { globalId, matchEmail } = matchKeys(r.record);
    return globalId ? db.doc(`memberGlobalIds/${sha256(globalId)}`) : matchEmail ? db.doc(`memberEmails/${sha256(matchEmail)}`) : null;
  });
  const present = refs.filter(r => r !== null);
  const found = present.length ? await db.getAll(...present) : [];
  return refs.length - found.filter(s => s.exists).length;
}

/** Shows what an import would do, without changing anything. */
export async function previewHistory(token: string, kindInput: HistoryKind, csv: string) {
  const kind = requireKind(kindInput);
  const { db } = await importerContext(token, kind);
  const file = fileData(kind, csv);
  const counts = { new: 0, existing: 0, problem: 0, unmatched: 0 };
  const problems: { row: number; issues: string[]; summary: string }[] = [];
  for (let i = 0; i < file.rows.length; i += chunkSize) {
    const chunk = file.rows.slice(i, i + chunkSize);
    const stored = await readStored(db, kind, chunk);
    const fresh: HistoryRow[] = [];
    for (const row of chunk) {
      const { decision, issues } = judge(row, stored.get(row.row));
      counts[decision]++;
      if (decision === "new") fresh.push(row);
      if (decision === "problem") problems.push({ row: row.row, issues, summary: summarise(row) });
    }
    counts.unmatched += await countUnmatched(db, fresh);
  }
  const receipt = await db.doc(`historyImports/${file.id}`).get();
  return {
    id: file.id, kind, total: file.rows.length, counts, problems: problems.slice(0, 200),
    progress: receipt.exists ? Number(receipt.get("offset")) : 0, completed: receipt.get("completed") === true,
  };
}

function summarise({ record }: HistoryRow): string {
  if ("reference" in record) return [record.reference, record.payerName, record.paidOn].filter(Boolean).join(" · ");
  return [record.name, record.eventTitle, record.eventDate].filter(Boolean).join(" · ");
}

/**
 * Imports the next chunk of a previewed file; call until `completed`. An
 * interrupted import resumes where it stopped. Existing records are never
 * overwritten: rows with problems are skipped and stay listed in the preview.
 */
export async function importHistoryChunk(token: string, kindInput: HistoryKind, csv: string, previewId: string) {
  const kind = requireKind(kindInput);
  const { db, access, actor } = await importerContext(token, kind);
  const file = fileData(kind, csv);
  if (file.id !== previewId) throw new WorkflowError("This file changed. Preview it again.");
  const { collection, permission, denied, area } = settings[kind];
  const ref = db.doc(`historyImports/${file.id}`);

  return db.runTransaction(async tx => {
    requirePermission(readStaffRecord(await tx.get(access)), permission, new Date(), denied);
    const previous = (await tx.get(ref)).data();
    const offset: number = previous?.offset ?? 0;
    const totals = (previous?.totals ?? { added: 0, existing: 0, skipped: 0 }) as { added: number; existing: number; skipped: number };
    if (previous?.completed) return { completed: true, offset, totals };
    const chunk = file.rows.slice(offset, offset + chunkSize);
    const stored = await readStored(db, kind, chunk, refs => tx.getAll(...refs));

    for (const row of chunk) {
      const { decision } = judge(row, stored.get(row.row));
      if (decision === "existing") { totals.existing++; continue; }
      if (decision === "problem") { totals.skipped++; continue; }
      tx.create(db.doc(`${collection}/${row.key}`), {
        ...row.record, ...matchKeys(row.record), importId: file.id, importedAt: FieldValue.serverTimestamp(),
      });
      totals.added++;
    }
    const next = offset + chunk.length;
    const completed = next === file.rows.length;
    tx.set(ref, {
      ...(!previous ? { kind, total: file.rows.length, startedBy: actor, startedAt: FieldValue.serverTimestamp() } : {}),
      offset: next, completed, totals, updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    if (completed) {
      recordActivity(tx, db, actor, {
        area, action: `history.import.${kind}`, target: file.id,
        summary: `Imported ${historyKinds[kind].label}: ${totals.added} added, ${totals.existing} already present, ${totals.skipped} skipped with problems`,
      });
    }
    return { completed, offset: next, totals };
  });
}

/** The ten most recent imports of one kind. */
export async function recentHistoryImports(token: string, kindInput: HistoryKind) {
  const kind = requireKind(kindInput);
  const { db } = await importerContext(token, kind);
  // Filtered in memory: the newest imports of both kinds together are few, and this needs no composite index.
  const page = await db.collection("historyImports").orderBy("updatedAt", "desc").limit(40).get();
  return page.docs.filter(d => d.get("kind") === kind).slice(0, 10).map(doc => ({
    id: doc.id, total: Number(doc.get("total")), completed: doc.get("completed") === true,
    actor: String(doc.get("startedBy.email") ?? doc.get("startedBy.uid")),
    at: doc.get("updatedAt").toDate().toISOString() as string,
    totals: doc.get("totals") as { added: number; existing: number; skipped: number },
  }));
}

const shown = 100;

async function historyOf(db: Firestore, collection: string, member: { globalId: string | null; email: string }) {
  const rows = db.collection(collection);
  const [byGlobal, byEmail] = await Promise.all([
    member.globalId ? rows.where("globalId", "==", member.globalId).limit(shown).get() : null,
    rows.where("matchEmail", "==", member.email).limit(shown).get(),
  ]);
  const docs = new Map([...(byGlobal?.docs ?? []), ...byEmail.docs].map(d => [d.id, d]));
  return [...docs.values()];
}

/** A member's history from the old systems, newest first, for the member portal. */
export async function historyForMember(db: Firestore, member: { globalId: string | null; email: string }) {
  const [payments, attendance] = await Promise.all([historyOf(db, "erpPayments", member), historyOf(db, "pastAttendance", member)]);
  return {
    payments: payments.map(d => {
      const p = d.data() as PaymentHistory;
      return { id: d.id, reference: p.reference, paidOn: p.paidOn, amountUgx: p.amountUgx, purpose: p.purpose, method: p.method, period: p.period };
    }).sort((a, b) => b.paidOn.localeCompare(a.paidOn)).slice(0, shown),
    attendance: attendance.map(d => {
      const a = d.data() as AttendanceHistory;
      return { id: d.id, eventTitle: a.eventTitle, eventDate: a.eventDate, attended: a.attended, cpdHours: a.cpdHours };
    }).sort((a, b) => b.eventDate.localeCompare(a.eventDate)).slice(0, shown),
  };
}
