import "server-only";
import { createHash } from "node:crypto";
import { FieldValue, type DocumentReference, type DocumentSnapshot, type Firestore, type Transaction } from "firebase-admin/firestore";
import { memberSearchKeys, sameMember, type Decision, type MemberRecord, type RegisterSource } from "./model.ts";

/**
 * The register keeps one document per source record, plus two lookup links:
 * `memberGlobalIds/{sha256(globalId)}` (used to verify member prices) and
 * `memberEmails/{sha256(email)}` (used to match a member to their sign-in).
 * Each Global ID and each email belongs to at most one member.
 */
const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

export function memberKey(source: RegisterSource, sourceId: string) {
  return sha256(JSON.stringify([source, sourceId]));
}

function links(db: Firestore, record: Pick<MemberRecord, "globalId" | "email">) {
  return {
    global: record.globalId ? db.doc(`memberGlobalIds/${sha256(record.globalId)}`) : null,
    email: record.email ? db.doc(`memberEmails/${sha256(record.email)}`) : null,
  };
}

type Read = (refs: DocumentReference[]) => Promise<DocumentSnapshot[]>;

export interface Placement {
  key: string;
  record: MemberRecord;
  member: DocumentSnapshot;
  global: DocumentSnapshot | null;
  email: DocumentSnapshot | null;
}

/** Reads the member document and the links a record would use, in one batch. */
export async function readPlacements(db: Firestore, records: MemberRecord[], read: Read): Promise<Placement[]> {
  const planned = records.map(record => {
    const key = memberKey(record.source, record.sourceId);
    const { global, email } = links(db, record);
    return { key, record, refs: [db.doc(`members/${key}`), global, email] };
  });
  const refs = planned.flatMap(p => p.refs.filter(r => r !== null));
  const snapshots = refs.length ? await read(refs) : [];
  const byPath = new Map(snapshots.map(s => [s.ref.path, s]));
  return planned.map(({ key, record, refs: [member, global, email] }) => ({
    key, record, member: byPath.get(member!.path)!,
    global: global ? byPath.get(global.path)! : null, email: email ? byPath.get(email.path)! : null,
  }));
}

/** Problems that stop a record being placed: an identity already used by someone else. */
export function linkConflicts(p: Placement): string[] {
  const issues: string[] = [];
  if (p.global?.exists && p.global.get("memberId") !== p.key) issues.push("global_conflict");
  if (p.email?.exists && p.email.get("memberId") !== p.key) issues.push("email_conflict");
  return issues;
}

/**
 * Bulk import adds new members only. A record that is already present
 * unchanged is skipped; anything that differs, or a half-written identity,
 * is held for a person to review.
 */
export function judgeImport(p: Placement): { decision: Decision; issues: string[] } {
  const issues = linkConflicts(p);
  if (p.member.exists && !sameMember(p.member.data()!, p.record)) issues.push("source_conflict");
  if (issues.length) return { decision: "held", issues };
  const linksPresent = (!p.global || p.global.exists) && (!p.email || p.email.exists);
  const linksAbsent = !p.global?.exists && !p.email?.exists;
  if (p.member.exists) return linksPresent ? { decision: "existing", issues } : { decision: "held", issues: ["index_conflict"] };
  return linksAbsent ? { decision: "ready", issues } : { decision: "held", issues: ["index_conflict"] };
}

/** Reads the links an existing member currently owns, so a change can release them. Call before any writes. */
export async function readPreviousLinks(tx: Transaction, db: Firestore, p: Placement) {
  if (!p.member.exists) return [];
  const previous = links(db, { globalId: p.member.get("globalId") ?? null, email: p.member.get("email") ?? null });
  const stale = [
    previous.global && previous.global.path !== links(db, p.record).global?.path ? previous.global : null,
    previous.email && previous.email.path !== links(db, p.record).email?.path ? previous.email : null,
  ].filter(r => r !== null);
  const snapshots = stale.length ? await tx.getAll(...stale) : [];
  return snapshots.filter(s => s.exists && s.get("memberId") === p.key).map(s => s.ref);
}

/**
 * Writes a member and its links. `released` are links from the member's
 * previous details (from readPreviousLinks) that no longer apply.
 */
export function writeMember(tx: Transaction, db: Firestore, p: Placement, released: DocumentReference[],
  origin: { batchId?: string; exceptionId?: string; applicationId?: string }) {
  const ref = db.doc(`members/${p.key}`);
  const data = { ...p.record, search: memberSearchKeys(p.record), updatedAt: FieldValue.serverTimestamp() };
  if (p.member.exists) tx.set(ref, { ...data, ...origin }, { merge: true });
  else tx.create(ref, { ...data, ...origin, createdAt: FieldValue.serverTimestamp() });
  for (const stale of released) tx.delete(stale);
  const { global, email } = links(db, p.record);
  if (global) tx.set(global, { memberId: p.key });
  if (email) tx.set(email, { memberId: p.key });
}
