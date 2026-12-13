import "server-only";
import { FieldValue, Timestamp, type DocumentSnapshot } from "firebase-admin/firestore";
import { staffContext, type StaffContext } from "../../lib/staff/context.ts";
import { recordActivity } from "../../lib/staff/activity.ts";
import { WorkflowError } from "../../lib/staff/error.ts";
import { permissionsOf, type Actor, type Permission } from "../access/model.ts";
import { readStaffRecord } from "../access/store.ts";
import {
  checkMemberFields, issueLabels, registerSources, sources, type ExceptionState, type MemberFields, type MemberRecord, type Source,
} from "./model.ts";
import { linkConflicts, readPlacements, readPreviousLinks, writeMember } from "./register.ts";

const idFormat = /^[a-f0-9]{64}-\d{1,4}$/;
const reasonLimit = 500;
const iso = (value: unknown) => value instanceof Timestamp ? value.toDate().toISOString() : null;
const who = (actor?: Actor | null) => actor ? actor.email ?? actor.uid : null;

async function granted(ctx: StaffContext) {
  return permissionsOf(readStaffRecord(await ctx.access.get()), new Date());
}

async function requireAny(ctx: StaffContext, needed: Permission[]) {
  const held = await granted(ctx);
  if (!needed.some(p => held.has(p))) throw new WorkflowError("Your account cannot review member records.");
  return held;
}

function requireId(id: unknown): string {
  if (typeof id !== "string" || !idFormat.test(id)) throw new WorkflowError("Choose a row to review.");
  return id;
}

function requireReason(value: unknown): string {
  const reason = typeof value === "string" ? value.trim() : "";
  if (!reason || reason.length > reasonLimit) throw new WorkflowError(`Give a reason (up to ${reasonLimit} characters).`);
  return reason;
}

function describe(issues: string[]) {
  return issues.map(i => issueLabels[i] ?? i).join("; ");
}

export interface ExceptionView {
  id: string;
  source: Source;
  row: number;
  fields: MemberFields;
  issues: string[];
  state: ExceptionState;
  createdAt: string | null;
  proposal: { fields: MemberFields; by: string; byUid: string; at: string | null } | null;
  lastRejection: { reason: string; by: string } | null;
  decidedBy: string | null;
  decidedAt: string | null;
  reason: string | null;
}

function view(doc: DocumentSnapshot): ExceptionView {
  const proposal = doc.get("proposal") as { fields: MemberFields; by: Actor; at: unknown } | undefined;
  const rejection = doc.get("lastRejection") as { reason: string; by: Actor } | undefined;
  return {
    id: doc.id, source: doc.get("source"), row: Number(doc.get("row")), fields: doc.get("fields"), issues: doc.get("issues") ?? [],
    state: doc.get("state"), createdAt: iso(doc.get("createdAt")),
    proposal: proposal ? { fields: proposal.fields, by: who(proposal.by)!, byUid: proposal.by.uid, at: iso(proposal.at) } : null,
    lastRejection: rejection ? { reason: rejection.reason, by: who(rejection.by)! } : null,
    decidedBy: who(doc.get("decidedBy")), decidedAt: iso(doc.get("decidedAt")), reason: doc.get("reason") ?? null,
  };
}

/** Rows set aside by imports: those to review, corrections awaiting approval, and recent outcomes. */
export async function listExceptions(token: string) {
  const ctx = await staffContext(token);
  const held = await requireAny(ctx, ["members.manage", "members.approve"]);
  const rows = ctx.db.collection("memberExceptions");
  const [open, pending, settled] = await Promise.all([
    rows.where("state", "==", "open").limit(500).get(),
    rows.where("state", "==", "pendingApproval").limit(500).get(),
    // Only settled rows have decidedAt, so this needs no composite index.
    rows.orderBy("decidedAt", "desc").limit(15).get(),
  ]);
  const byRow = (a: ExceptionView, b: ExceptionView) => (a.createdAt ?? "").localeCompare(b.createdAt ?? "") || a.row - b.row;
  return {
    canCorrect: held.has("members.manage"), canApprove: held.has("members.approve"), me: ctx.actor.uid,
    open: open.docs.map(view).sort(byRow), pending: pending.docs.map(view).sort(byRow), settled: settled.docs.map(view),
  };
}

/** Checks corrected details as far as possible before anyone is asked to approve them. */
async function checkCorrection(ctx: StaffContext, source: Source, fields: MemberFields) {
  const { record, issues } = checkMemberFields(source, fields, { requireGlobalId: false });
  if (issues.length) throw new WorkflowError(`Correct these details first: ${describe(issues)}.`);
  return record;
}

/**
 * The Membership officer proposes corrected details for a held row. Nothing
 * reaches the register until a different person approves (questionnaire §1:
 * data corrections need a second person).
 */
export async function proposeCorrection(token: string, id: string, fields: MemberFields) {
  const ctx = await staffContext(token);
  const ref = ctx.db.doc(`memberExceptions/${requireId(id)}`);
  await ctx.db.runTransaction(async tx => {
    if (!permissionsOf(readStaffRecord(await tx.get(ctx.access)), new Date()).has("members.manage")) {
      throw new WorkflowError("Membership officer access is required.");
    }
    const row = await tx.get(ref);
    if (!row.exists || row.get("state") !== "open") throw new WorkflowError("This row is no longer waiting for review.");
    const record = await checkCorrection(ctx, row.get("source"), fields);
    const [placement] = await readPlacements(ctx.db, [record], refs => tx.getAll(...refs));
    const conflicts = linkConflicts(placement);
    if (conflicts.length) throw new WorkflowError(`These details clash with the register: ${describe(conflicts)}.`);
    tx.update(ref, { state: "pendingApproval", proposal: { fields: { ...fields }, by: ctx.actor, at: FieldValue.serverTimestamp() } });
    recordActivity(tx, ctx.db, ctx.actor, {
      area: "members", action: "members.correction.propose", target: ref.id,
      summary: `Proposed a correction to ${sources[row.get("source") as Source]} row ${row.get("row")} (${record.name || record.sourceId})`,
    });
  });
}

/** Leaves a row out of the register, with a reason. The import file itself is not changed. */
export async function dismissException(token: string, id: string, reason: string) {
  const ctx = await staffContext(token);
  const why = requireReason(reason);
  const ref = ctx.db.doc(`memberExceptions/${requireId(id)}`);
  await ctx.db.runTransaction(async tx => {
    if (!permissionsOf(readStaffRecord(await tx.get(ctx.access)), new Date()).has("members.manage")) {
      throw new WorkflowError("Membership officer access is required.");
    }
    const row = await tx.get(ref);
    if (!row.exists || row.get("state") !== "open") throw new WorkflowError("This row is no longer waiting for review.");
    tx.update(ref, { state: "dismissed", reason: why, decidedBy: ctx.actor, decidedAt: FieldValue.serverTimestamp() });
    recordActivity(tx, ctx.db, ctx.actor, {
      area: "members", action: "members.exception.dismiss", target: ref.id,
      summary: `Left ${sources[row.get("source") as Source]} row ${row.get("row")} out of the register: ${why}`,
    });
  });
}

async function decide(token: string, id: string) {
  const ctx = await staffContext(token);
  return { ctx, ref: ctx.db.doc(`memberExceptions/${requireId(id)}`) };
}

function requireChecker(ctx: StaffContext, held: Set<Permission>, row: DocumentSnapshot) {
  if (!held.has("members.approve")) throw new WorkflowError("Approval permission is required for member corrections.");
  if (row.get("state") !== "pendingApproval") throw new WorkflowError("This correction is no longer awaiting approval.");
  if (row.get("proposal.by.uid") === ctx.actor.uid) throw new WorkflowError("A different person must approve or reject a correction you proposed.");
}

/** A second person approves a correction; the member is added or updated with its identity links. */
export async function approveCorrection(token: string, id: string): Promise<{ memberId: string }> {
  const { ctx, ref } = await decide(token, id);
  return ctx.db.runTransaction(async tx => {
    const held = permissionsOf(readStaffRecord(await tx.get(ctx.access)), new Date());
    const row = await tx.get(ref);
    if (!row.exists) throw new WorkflowError("This row is unavailable.");
    requireChecker(ctx, held, row);
    const record: MemberRecord = await checkCorrection(ctx, row.get("source"), row.get("proposal.fields"));
    const [placement] = await readPlacements(ctx.db, [record], refs => tx.getAll(...refs));
    const conflicts = linkConflicts(placement);
    if (conflicts.length) throw new WorkflowError(`The register changed since this was proposed: ${describe(conflicts)}. Reject it with a reason.`);
    const released = await readPreviousLinks(tx, ctx.db, placement);

    writeMember(tx, ctx.db, placement, released, { exceptionId: ref.id });
    tx.update(ref, { state: "imported", memberId: placement.key, decidedBy: ctx.actor, decidedAt: FieldValue.serverTimestamp() });
    recordActivity(tx, ctx.db, ctx.actor, {
      area: "members", action: "members.correction.approve", target: ref.id,
      summary: `${placement.member.exists ? "Updated" : "Added"} ${record.name || record.sourceId} in the register from a reviewed ${registerSources[record.source]} row ` +
        `(proposed by ${row.get("proposal.by.email") ?? row.get("proposal.by.uid")})`,
    });
    return { memberId: placement.key };
  });
}

/** Sends a correction back to the Membership officer with a reason. */
export async function rejectCorrection(token: string, id: string, reason: string) {
  const why = requireReason(reason);
  const { ctx, ref } = await decide(token, id);
  await ctx.db.runTransaction(async tx => {
    const held = permissionsOf(readStaffRecord(await tx.get(ctx.access)), new Date());
    const row = await tx.get(ref);
    if (!row.exists) throw new WorkflowError("This row is unavailable.");
    requireChecker(ctx, held, row);
    tx.update(ref, { state: "open", proposal: FieldValue.delete(), lastRejection: { reason: why, by: ctx.actor } });
    recordActivity(tx, ctx.db, ctx.actor, {
      area: "members", action: "members.correction.reject", target: ref.id,
      summary: `Sent back the correction to ${sources[row.get("source") as Source]} row ${row.get("row")}: ${why}`,
    });
  });
}
