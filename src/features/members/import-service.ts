import "server-only";
import { createHash } from "node:crypto";
import { FieldValue, type DocumentSnapshot, type Firestore, type Transaction } from "firebase-admin/firestore";
import { staffContext, type StaffContext } from "../../lib/staff/context.ts";
import { recordActivity } from "../../lib/staff/activity.ts";
import { WorkflowError } from "../../lib/staff/error.ts";
import { requirePermission } from "../access/model.ts";
import { readStaffRecord } from "../access/store.ts";
import { readMemberRows, type CsvRow } from "./csv.ts";
import { sources, type ImportRow, type Member, type Source, type Totals } from "./model.ts";

const chunkSize = 100;
const maxRows = 2000;
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
function requireOfficer(access: DocumentSnapshot) {
  requirePermission(readStaffRecord(access), "members.manage", new Date(), "Membership officer access is required.");
}

async function officerContext(token: string) {
  const ctx = await staffContext(token);
  requireOfficer(await ctx.access.get());
  return ctx;
}

function fileData(source: Source, csv: string) {
  if (!Object.hasOwn(sources, source)) throw new WorkflowError("Choose a recognised source.");
  if (typeof csv !== "string" || Buffer.byteLength(csv) > 512 * 1024) {
    throw new WorkflowError("Upload a CSV of up to 512 KiB.");
  }
  const rows = readMemberRows(csv);
  if (!rows.length || rows.length > maxRows) throw new WorkflowError("Use a file with 1 to 2,000 data rows.");
  return { id: hash(source + "\0" + csv), rows };
}

function memberKey(source: Source, id: string) { return hash(JSON.stringify([source, id])); }

async function reviewChunk(db: Firestore, source: Source, rows: CsvRow[], tx?: Transaction): Promise<ImportRow[]> {
  const refs = rows.filter(r => !r.issues.length).flatMap(r => [
    db.collection("members").doc(memberKey(source, r.sourceId)),
    db.collection("memberGlobalIds").doc(hash(r.globalId)),
  ]);
  const docs = refs.length ? await (tx ? tx.getAll(...refs) : db.getAll(...refs)) : [];
  const byPath = new Map(docs.map(s => [s.ref.path, s]));
  return rows.map(r => {
    const issues = [...r.issues];
    const key = memberKey(source, r.sourceId);
    const member = byPath.get("members/" + key)?.data();
    const link = byPath.get("memberGlobalIds/" + hash(r.globalId))?.data();
    if (!issues.length) {
      if (link && link.memberId !== key) issues.push("global_conflict");
      if (member && (member.globalId !== r.globalId || member.status !== r.status || member.name !== r.name)) issues.push("source_conflict");
      if (Boolean(member) !== Boolean(link) && !issues.length) issues.push("index_conflict");
    }
    return { ...r, source, issues, decision: issues.length ? "held" : member ? "existing" : "ready" };
  });
}

export async function previewMembers(token: string, source: Source, csv: string) {
  const { db } = await officerContext(token);
  const { id, rows } = fileData(source, csv);
  const review: ImportRow[] = [];
  for (let i = 0; i < rows.length; i += chunkSize) {
    review.push(...await reviewChunk(db, source, rows.slice(i, i + chunkSize)));
  }
  const receipt = await db.collection("memberImports").doc(id).get();
  return { id, rows: review, progress: receipt.exists ? Number(receipt.get("offset")) : 0,
    completed: receipt.get("completed") === true };
}

export async function confirmMembers(token: string, source: Source, csv: string, previewId: string, approvedRows: number[]) {
  const ctx = await officerContext(token);
  const file = fileData(source, csv);
  if (file.id !== previewId) throw new WorkflowError("This file changed. Preview it again.");
  if (!Array.isArray(approvedRows) || approvedRows.length > file.rows.length ||
      approvedRows.some(n => !Number.isInteger(n) || n < 1 || n > file.rows.length)) {
    throw new WorkflowError("Invalid preview. Review the file again.");
  }
  return commitChunk(ctx, source, file, approvedRows);
}

async function commitChunk({ db, access, identity, actor: staffActor }: StaffContext, source: Source, file: ReturnType<typeof fileData>, approvedRows: number[]) {
  const ref = db.collection("memberImports").doc(file.id);
  return db.runTransaction(async tx => {
    requireOfficer(await tx.get(access));
    const previous = (await tx.get(ref)).data();
    const offset: number = previous?.offset ?? 0;
    const totals: Totals = previous?.totals ?? { imported: 0, existing: 0, held: 0 };
    if (previous?.completed) return { completed: true, offset, totals };
    const approved = new Set<number>(previous?.approvedRows ?? approvedRows);
    const chunk = file.rows.slice(offset, offset + chunkSize);
    const reviewed = await reviewChunk(db, source, chunk, tx);
    const held: { row: number; issues: string[] }[] = [];
    for (const row of reviewed) {
      if (row.decision === "existing") { totals.existing++; continue; }
      if (row.decision === "held" || !approved.has(row.row)) {
        totals.held++;
        held.push({ row: row.row, issues: row.issues.length ? row.issues : ["outside_preview"] });
        continue;
      }
      const key = memberKey(source, row.sourceId);
      const { sourceId, globalId, name, status } = row;
      const member: Member = { source, sourceId, globalId, name, status };
      tx.create(db.collection("members").doc(key), { ...member, batchId: file.id, createdAt: FieldValue.serverTimestamp() });
      tx.create(db.collection("memberGlobalIds").doc(hash(globalId)), { memberId: key });
      totals.imported++;
    }
    const next = offset + chunk.length;
    const completed = next === file.rows.length;
    const actor = { uid: identity.uid, email: identity.email ?? null };
    tx.create(ref.collection("chunks").doc(String(offset)), { actor, offset, next, held, at: FieldValue.serverTimestamp() });
    tx.set(ref, {
      ...(!previous ? { source, total: file.rows.length, approvedRows: [...approved], startedBy: actor, startedAt: FieldValue.serverTimestamp() } : {}),
      offset: next, completed, totals, updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    if (completed) {
      recordActivity(tx, db, staffActor, {
        area: "members", action: "members.import", target: file.id,
        summary: `Imported ${sources[source]} file: ${totals.imported} added, ${totals.existing} existing, ${totals.held} held`,
      });
    }
    return { completed, offset: next, totals };
  });
}

export async function readRegister(token: string, after?: string, exactGlobalId?: string) {
  const { db } = await officerContext(token);
  const members = db.collection("members");
  const query = exactGlobalId?.trim()
    ? members.where("globalId", "==", exactGlobalId.trim())
    : members.orderBy("__name__");
  if (after && !/^[a-f0-9]{64}$/.test(after)) throw new WorkflowError("Invalid register page.");
  const page = await (after ? query.startAfter(after) : query).limit(26).get();
  const items = page.docs.slice(0, 25).map(doc => {
    const { source, sourceId, globalId, name, status } = doc.data();
    return { id: doc.id, source, sourceId, globalId, name, status } as Member & { id: string };
  });
  return { items, next: page.size > 25 ? items.at(-1)!.id : null };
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
