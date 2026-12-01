import "server-only";
import { FieldValue, type Firestore, type Transaction } from "firebase-admin/firestore";

export interface OutgoingMail {
  to: string;
  subject: string;
  text: string;
  /** Groups messages for reporting, for example `event.registration`. */
  category: string;
}

/**
 * Queues an email in the `mail` collection inside the caller's transaction.
 * The document shape is what the Firebase "Trigger Email from Firestore"
 * extension reads, so installing it with IIA Uganda's SMTP account sends
 * queued messages without code changes. Until then messages wait safely.
 */
export function queueMail(tx: Transaction, db: Firestore, mail: OutgoingMail) {
  tx.create(db.collection("mail").doc(), {
    to: mail.to,
    message: { subject: mail.subject, text: mail.text },
    category: mail.category,
    queuedAt: FieldValue.serverTimestamp(),
  });
}

/** IIA Uganda's notification inbox for new registrations, if configured. */
export function notificationsAddress(): string | null {
  const address = process.env.IIA_NOTIFICATIONS_EMAIL?.trim();
  return address && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address) ? address : null;
}
