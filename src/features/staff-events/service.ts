import "server-only";
import { getAuth } from "firebase-admin/auth";
import { FieldPath, FieldValue, Timestamp, getFirestore } from "firebase-admin/firestore";
import { staffAdmin } from "../../lib/firebase/staff-admin.ts";
import {
  applyCommand, requireRole, startInstant, validateSlug, WorkflowError,
  type AuditEntry, type DraftCommand, type EventDraft,
} from "./model.ts";

async function staffContext(token: string) {
  const app = staffAdmin();
  if (typeof token !== "string" || !token) throw new WorkflowError("Sign in to continue.");
  const identity = await getAuth(app).verifyIdToken(token, true).catch((error: unknown) => {
    const code = (error as { code?: string }).code;
    if (["auth/id-token-expired", "auth/id-token-revoked", "auth/argument-error", "auth/invalid-id-token",
         "auth/user-disabled", "auth/user-not-found"].includes(code ?? "")) {
      throw new WorkflowError("Your sign-in has expired. Sign in again.");
    }
    throw error;
  });
  const db = getFirestore(app);
  return { db, identity, access: db.collection("staffAccess").doc(identity.uid) };
}

export async function listDrafts(token: string, after?: string) {
  const { db, access } = await staffContext(token);
  const role = requireRole((await access.get()).get("eventRole"), "save");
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
  requireRole((await access.get()).get("eventRole"), "save");
  const ref = db.collection("eventDrafts").doc(validateSlug(slug));
  const [snapshot, log] = await Promise.all([ref.get(), ref.collection("history").orderBy("version", "desc").limit(20).get()]);
  if (!snapshot.exists) throw new WorkflowError("This draft is unavailable.");
  const history: AuditEntry[] = log.docs.map(doc => ({
    version: doc.get("version"), operation: doc.get("operation"), actor: doc.get("actor"),
    at: (doc.get("at") as Timestamp).toDate().toISOString(),
  }));
  return { draft: snapshot.data() as EventDraft, history };
}

export async function changeDraft(token: string, command: DraftCommand) {
  const { db, identity, access } = await staffContext(token);
  const slug = validateSlug(command?.slug);
  const draftRef = db.collection("eventDrafts").doc(slug);
  const publicRef = db.collection("publicEvents").doc(slug);
  return db.runTransaction(async tx => {
    const role = requireRole((await tx.get(access)).get("eventRole"), command.operation);
    const previous = (await tx.get(draftRef)).data() as EventDraft | undefined;
    const draft = applyCommand(role, previous ?? null, command);
    if (!previous && (await tx.get(publicRef)).exists) {
      throw new WorkflowError("An existing published event already uses this link.");
    }
    tx.set(draftRef, draft);
    if (command.operation === "publish") {
      tx.set(publicRef, {
        title: draft.title, venue: draft.venue, description: draft.description,
        startsAt: Timestamp.fromDate(startInstant(draft.startLocal)),
      });
    }
    if (command.operation === "withdraw") tx.delete(publicRef);
    tx.create(draftRef.collection("history").doc(String(draft.version)), {
      version: draft.version, operation: command.operation, uid: identity.uid,
      actor: identity.email ?? identity.uid, at: FieldValue.serverTimestamp(),
    });
    return draft;
  });
}
