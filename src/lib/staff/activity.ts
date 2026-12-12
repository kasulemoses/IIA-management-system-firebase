import "server-only";
import { FieldValue, type Firestore, type Transaction } from "firebase-admin/firestore";
import type { Actor } from "../../features/access/model.ts";

export type ActivityArea = "events" | "members" | "staff" | "payments" | "checkIn" | "applications";

export interface Activity {
  area: ActivityArea;
  /** Stable machine-readable action, for example `event.publish`. */
  action: string;
  target: string;
  summary: string;
}

/**
 * Appends to the central activity log inside the caller's transaction, so an
 * action and its record are committed together or not at all.
 */
export function recordActivity(tx: Transaction, db: Firestore, actor: Actor, activity: Activity) {
  tx.create(db.collection("activityLog").doc(), { ...activity, actor, at: FieldValue.serverTimestamp() });
}
