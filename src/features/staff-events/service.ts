import "server-only";
import { FieldPath, FieldValue, Timestamp, type DocumentSnapshot } from "firebase-admin/firestore";
import { staffContext } from "../../lib/staff/context.ts";
import { recordActivity } from "../../lib/staff/activity.ts";
import { permissionsOf } from "../access/model.ts";
import { readStaffRecord } from "../access/store.ts";
import {
  applyCommand, normalizeDraft, requireRole, toPublishedEvent, validateSlug, WorkflowError,
  type AuditEntry, type DraftCommand, type EventDraft, type EventRole, type Operation,
} from "./model.ts";

/** Maps a staff member's current permissions to the event workflow role. */
function eventRole(snapshot: DocumentSnapshot): EventRole | undefined {
  const granted = permissionsOf(readStaffRecord(snapshot), new Date());
  if (granted.has("events.publish")) return "publisher";
  if (granted.has("events.draft")) return "editor";
  return undefined;
}

const activityLabels: Record<Operation, string> = { save: "Saved event draft", publish: "Published event", withdraw: "Withdrew event" };

export async function listDrafts(token: string, after?: string) {
  const { db, access } = await staffContext(token);
  const role = requireRole(eventRole(await access.get()), "save");
  let query = db.collection("eventDrafts").orderBy(FieldPath.documentId()).limit(26);
  if (after) query = query.startAfter(validateSlug(after));
  const snapshot = await query.get();
  const items = snapshot.docs.slice(0, 25).map(doc => ({
    slug: doc.id, title: String(doc.get("title")), version: Number(doc.get("version")),
    publishedVersion: doc.get("publishedVersion") as number | null,
  }));
  return { role, items, next: snapshot.size > 25 ? items[items.length - 1].slug : null };
}

export async function openDraft(token: string, slug: string) {
  const { db, access } = await staffContext(token);
  requireRole(eventRole(await access.get()), "save");
  const ref = db.collection("eventDrafts").doc(validateSlug(slug));
  const [snapshot, log] = await Promise.all([ref.get(), ref.collection("history").orderBy("version", "desc").limit(20).get()]);
  if (!snapshot.exists) throw new WorkflowError("This draft is unavailable.");
  const history: AuditEntry[] = log.docs.map(doc => ({
    version: doc.get("version"), operation: doc.get("operation"), actor: doc.get("actor"),
    at: (doc.get("at") as Timestamp).toDate().toISOString(),
  }));
  return { draft: normalizeDraft(snapshot.data() as EventDraft), history };
}

export async function changeDraft(token: string, command: DraftCommand) {
  const { db, identity, actor, access } = await staffContext(token);
  const slug = validateSlug(command?.slug);
  const draftRef = db.collection("eventDrafts").doc(slug);
  const publicRef = db.collection("publicEvents").doc(slug);
  return db.runTransaction(async tx => {
    const role = requireRole(eventRole(await tx.get(access)), command.operation);
    const stored = (await tx.get(draftRef)).data() as EventDraft | undefined;
    const previous = stored && normalizeDraft(stored);
    const draft = applyCommand(role, previous ?? null, command);
    if (!previous && (await tx.get(publicRef)).exists) {
      throw new WorkflowError("An existing published event already uses this link.");
    }
    tx.set(draftRef, draft);
    if (command.operation === "publish") {
      const published = toPublishedEvent(draft);
      tx.set(publicRef, {
        ...published,
        startsAt: Timestamp.fromDate(published.startsAt),
        endsAt: Timestamp.fromDate(published.endsAt),
        registrationClosesAt: Timestamp.fromDate(published.registrationClosesAt),
      });
    }
    if (command.operation === "withdraw") tx.delete(publicRef);
    tx.create(draftRef.collection("history").doc(String(draft.version)), {
      version: draft.version, operation: command.operation, uid: identity.uid,
      actor: identity.email ?? identity.uid, at: FieldValue.serverTimestamp(),
    });
    recordActivity(tx, db, actor, {
      area: "events", action: "event." + command.operation, target: slug,
      summary: `${activityLabels[command.operation]} “${draft.title}” (version ${draft.version})`,
    });
    return draft;
  });
}
