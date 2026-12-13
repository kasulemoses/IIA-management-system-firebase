import "server-only";
import { createHash } from "node:crypto";
import { FieldValue, type Firestore, type Transaction } from "firebase-admin/firestore";
import { staffContext, type StaffContext } from "../../lib/staff/context.ts";
import { recordActivity } from "../../lib/staff/activity.ts";
import { WorkflowError } from "../../lib/staff/error.ts";
import { requirePermission } from "../access/model.ts";
import { readStaffRecord } from "../access/store.ts";
import { readMemberRows, type CsvRow } from "./csv.ts";
import { sources, type ExceptionState, type ImportRow, type Source, type Totals } from "./model.ts";
import { judgeImport, readPlacements, writeMember } from "./register.ts";

const chunkSize = 100;
const maxRows = 2000;
const maxBytes = 1024 * 1024;
const hash = (value: string) => createHash("sha256").update(value).digest("hex");

async function officerContext(token: string) {
  const ctx = await staffContext(token);
  requirePermission(readStaffRecord(await ctx.access.get()), "members.manage", new Date(), "Membership officer access is required.");
  return ctx;
}

function fileData(source: Source, csv: string) {
  if (!Object.hasOwn(sources, source)) throw new WorkflowError("Choose a recognised source.");
  if (typeof csv !== "string" || Buffer.byteLength(csv) > maxBytes) throw new WorkflowError("Upload a CSV of up to 1 MiB.");
  const rows = readMemberRows(source, csv);
  if (!rows.length || rows.length > maxRows) throw new WorkflowError("Use a file with 1 to 2,000 data rows.");
  return { id: hash(source + "\0" + csv), source, rows };
}

/** Checks rows against the register. Rows with problems in the file itself are not looked up. */
async function reviewRows(db: Firestore, rows: CsvRow[], tx?: Transaction): Promise<ImportRow[]> {
  const clean = rows.filter(r => !r.issues.length);
  const placements = await readPlacements(db, clean.map(r => r.record), refs => tx ? tx.getAll(...refs) : db.getAll(...refs));
  const byRow = new Map(clean.map((r, i) => [r.row, placements[i]]));
  return rows.map(r => {
    if (r.issues.length) return { ...r, decision: "held", issues: r.issues };
    const placement = byRow.get(r.row)!;
    return { ...r, ...judgeImport(placement) };
  });
}

/** Shows what an import would do, without changing anything. */
export async function previewMembers(token: string, source: Source, csv: string) {
  const { db } = await officerContext(token);
  const file = fileData(source, csv);
  const rows: ImportRow[] = [];
  for (let i = 0; i < file.rows.length; i += chunkSize) rows.push(...await reviewRows(db, file.rows.slice(i, i + chunkSize)));
  const receipt = await db.doc(`memberImports/${file.id}`).get();
  return { id: file.id, rows, progress: receipt.exists ? Number(receipt.get("offset")) : 0, completed: receipt.get("completed") === true };
}

/**
 * Imports the next chunk of a previewed file. Call repeatedly until
 * `completed`; an interrupted import resumes from where it stopped. Rows that
 * cannot be imported as they stand go to the review queue.
 */
export async function confirmMembers(token: string, source: Source, csv: string, previewId: string, approvedRows: number[]) {
  const ctx = await officerContext(token);
  const file = fileData(source, csv);
  if (file.id !== previewId) throw new WorkflowError("This file changed. Preview it again.");
  if (!Array.isArray(approvedRows) || approvedRows.length > file.rows.length ||
      approvedRows.some(n => !Number.isInteger(n) || n < 1 || n > file.rows.length)) {
    throw new WorkflowError("Invalid preview. Review the file again.");
  }
  return commitChunk(ctx, file, approvedRows);
}

async function commitChunk({ db, access, actor }: StaffContext, file: ReturnType<typeof fileData>, approvedRows: number[]) {
  const ref = db.doc(`memberImports/${file.id}`);
  return db.runTransaction(async tx => {
    requirePermission(readStaffRecord(await tx.get(access)), "members.manage", new Date(), "Membership officer access is required.");
    const previous = (await tx.get(ref)).data();
    const offset: number = previous?.offset ?? 0;
    const totals: Totals = previous?.totals ?? { imported: 0, existing: 0, held: 0 };
    if (previous?.completed) return { completed: true, offset, totals };
    const approved = new Set<number>(previous?.approvedRows ?? approvedRows);
    const chunk = file.rows.slice(offset, offset + chunkSize);
    const clean = chunk.filter(r => !r.issues.length);
    const placements = await readPlacements(db, clean.map(r => r.record), refs => tx.getAll(...refs));
    const byRow = new Map(clean.map((r, i) => [r.row, placements[i]]));

    // All reads are done; writes follow.
    const imported = new Set<string>();
    for (const row of chunk) {
      const placement = byRow.get(row.row);
      let { decision, issues } = placement ? judgeImport(placement) : { decision: "held" as const, issues: row.issues };
      // Two rows of one chunk claiming the same new identity: keep the first, hold the rest.
      if (decision === "ready" && placement && [placement.key, placement.record.globalId, placement.record.email].some(k => k && imported.has(k))) {
        decision = "held"; issues = ["index_conflict"];
      }
      if (decision === "ready" && !approved.has(row.row)) { decision = "held"; issues = ["outside_preview"]; }
      if (decision === "existing") { totals.existing++; continue; }
      if (decision === "held") {
        totals.held++;
        tx.set(db.doc(`memberExceptions/${file.id}-${row.row}`), {
          importId: file.id, source: file.source, row: row.row, fields: row.fields, issues,
          state: "open" satisfies ExceptionState, createdAt: FieldValue.serverTimestamp(),
        });
        continue;
      }
      writeMember(tx, db, placement!, [], { batchId: file.id });
      for (const k of [placement!.key, placement!.record.globalId, placement!.record.email]) if (k) imported.add(k);
      totals.imported++;
    }
    const next = offset + chunk.length;
    const completed = next === file.rows.length;
    tx.set(ref, {
      ...(!previous ? { source: file.source, total: file.rows.length, approvedRows: [...approved], startedBy: actor, startedAt: FieldValue.serverTimestamp() } : {}),
      offset: next, completed, totals, updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    if (completed) {
      recordActivity(tx, db, actor, {
        area: "members", action: "members.import", target: file.id,
        summary: `Imported ${sources[file.source]} file: ${totals.imported} added, ${totals.existing} already present, ${totals.held} set aside for review`,
      });
    }
    return { completed, offset: next, totals };
  });
}

export async function recentImports(token: string) {
  const { db } = await officerContext(token);
  const page = await db.collection("memberImports").orderBy("updatedAt", "desc").limit(10).get();
  return page.docs.map(doc => ({
    id: doc.id, source: doc.get("source") as Source, total: Number(doc.get("total")),
    completed: doc.get("completed") === true, actor: String(doc.get("startedBy.email") ?? doc.get("startedBy.uid")),
    at: doc.get("updatedAt").toDate().toISOString() as string, totals: doc.get("totals") as Totals,
  }));
}
