import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { getAuth } from "firebase-admin/auth";
import { FieldValue, Timestamp, getFirestore, type Firestore } from "firebase-admin/firestore";
import { adminApp } from "../../lib/firebase/admin.ts";
import { queueMail } from "../../lib/mail/outbox.ts";
import { siteUrl } from "../../lib/site-url.ts";
import { verifiedIdentity } from "../../lib/staff/context.ts";
import { WorkflowError } from "../../lib/staff/error.ts";
import { parsePublicEvent, slugFormat } from "../events/public-event-record.ts";
import type { MemberStatus } from "../members/model.ts";
import { normaliseEmail, type PaymentStatus } from "../registrations/model.ts";
import { historyForMember } from "../history/service.ts";
import { graceUntil } from "../subscriptions/model.ts";
import { kampalaToday } from "../../lib/format/dates.ts";
import { mayResend, portalSignInUrl, type PortalDocument } from "./model.ts";
import { requestView, type ProfileRequestView } from "./profile-service.ts";

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const adminDate = (value: unknown) => value instanceof Timestamp ? value.toDate() : null;
/** Events checked for a member's registrations, most recent first. */
const eventsShown = 100;

/**
 * Sends a sign-in link if the address belongs to a member. The answer is the
 * same either way, so the form cannot be used to find out who is a member.
 * One link per address per minute.
 */
export async function requestSignInLink(input: string): Promise<void> {
  const email = normaliseEmail(input);
  const app = adminApp();
  const db = getFirestore(app);
  const link = await db.doc(`memberEmails/${sha256(email)}`).get();
  if (!link.exists) return;
  const throttleRef = db.doc(`portalSignIn/${sha256(email)}`);
  if (!mayResend(adminDate((await throttleRef.get()).get("lastSentAt")), new Date())) return;

  const generated = await getAuth(app).generateSignInWithEmailLink(email, { url: `${siteUrl()}/portal`, handleCodeInApp: true });
  const url = portalSignInUrl(generated, siteUrl(), process.env.FIREBASE_API_KEY || "demo-api-key");
  await db.runTransaction(async tx => {
    const throttle = await tx.get(throttleRef);
    if (!mayResend(adminDate(throttle.get("lastSentAt")), new Date())) return;
    tx.set(throttleRef, { lastSentAt: FieldValue.serverTimestamp(), count: FieldValue.increment(1) }, { merge: true });
    queueMail(tx, db, {
      to: email, category: "portal.signIn",
      subject: "Your IIA Uganda member portal sign-in link",
      text: [
        "Use this link to sign in to the IIA Uganda member portal:", "", url, "",
        "The link works once and expires after a short time. If you did not ask for it, you can ignore this email.",
        "", "IIA Uganda",
      ].join("\n"),
    });
  });
}

export async function findMember(db: Firestore, email: string) {
  const link = await db.doc(`memberEmails/${sha256(email)}`).get();
  if (!link.exists) return null;
  const member = await db.doc(`members/${link.get("memberId")}`).get();
  // The link and the record must agree, so a stale link never shows someone else's details.
  return member.exists && member.get("email") === email ? member : null;
}

/** The signed-in member's verified email. Only email-link sign-in (or another verified address) is accepted. */
export async function memberIdentity(token: string) {
  const { identity } = await verifiedIdentity(token);
  if (!identity.email || identity.email_verified !== true) throw new WorkflowError("Sign in with the link sent to your email address.");
  return identity.email.toLowerCase();
}

export interface PortalEvent {
  slug: string;
  title: string;
  startsAt: string;
  endsAt: string;
  ticketName: string;
  amountUgx: number;
  paymentStatus: PaymentStatus;
  invoiceNumber: string | null;
  hasReceipt: boolean;
  checkedIn: boolean;
}

export interface PortalView {
  email: string;
  member: {
    name: string; globalId: string | null; status: MemberStatus; category: string; paidThrough: string | null;
    email: string; phone: string; organisation: string;
    /** While the subscription is overdue but benefits continue: the last day of grace. */
    graceUntil: string | null;
  } | null;
  events: PortalEvent[];
  /** Payments and past attendance brought over from the ERP and Hostalite. */
  history: Awaited<ReturnType<typeof historyForMember>>;
  /** The member's latest name or email change request, if any. */
  request: ProfileRequestView | null;
}

/**
 * What the member portal shows: membership status and details first (§6.1),
 * then the member's event registrations made with the same email address.
 */
export async function memberPortal(token: string): Promise<PortalView> {
  const email = await memberIdentity(token);
  const db = getFirestore(adminApp());
  const member = await findMember(db, email);
  if (!member) return { email, member: null, events: [], history: { payments: [], attendance: [] }, request: null };

  const [events, request, history] = await Promise.all([
    db.collection("publicEvents").orderBy("startsAt", "desc").limit(eventsShown).get(),
    db.doc(`profileRequests/${member.id}`).get(),
    historyForMember(db, { globalId: member.get("globalId") || null, email }),
  ]);
  const entries = events.empty ? [] : await db.getAll(...events.docs.map(e => db.doc(`eventRegistrations/${e.id}/entries/${sha256(email)}`)));
  const mine = events.docs.flatMap((doc, i) => {
    const entry = entries[i];
    if (!entry?.exists) return [];
    const event = parsePublicEvent(doc.id, doc.data(), adminDate);
    return [{
      slug: doc.id, title: event.title, startsAt: event.startsAt.toISOString(), endsAt: event.endsAt.toISOString(),
      ticketName: String(entry.get("ticket.name")), amountUgx: Number(entry.get("payment.amountUgx") ?? 0),
      paymentStatus: entry.get("payment.status"), invoiceNumber: entry.get("invoiceNumber") ?? null,
      hasReceipt: Boolean(entry.get("receiptNumber")), checkedIn: entry.get("checkedIn") === true,
    }];
  });

  const text = (key: string) => String(member.get(key) ?? "");
  return {
    email,
    member: {
      name: text("name"), globalId: member.get("globalId") || null, status: member.get("status"), category: text("category"),
      paidThrough: member.get("paidThrough") || null, email, phone: text("phone"), organisation: text("organisation"),
      graceUntil: graceUntil({ status: member.get("status"), paidThrough: member.get("paidThrough") || null }, kampalaToday()),
    },
    events: mine,
    history,
    request: request.exists ? requestView(request) : null,
  };
}

/**
 * Opens a ticket, invoice or receipt from the portal. Private links store only
 * a hash of their token, so the portal issues a fresh link to the same
 * document; earlier links keep working.
 */
export async function openMyDocument(token: string, kind: PortalDocument, slug: string): Promise<string> {
  const email = await memberIdentity(token);
  if (typeof slug !== "string" || slug.length > 100 || !slugFormat.test(slug)) throw new WorkflowError("Choose an event.");
  const db = getFirestore(adminApp());
  if (!await findMember(db, email)) throw new WorkflowError("No member record matches your email address.");
  const entry = await db.doc(`eventRegistrations/${slug}/entries/${sha256(email)}`).get();
  if (!entry.exists) throw new WorkflowError("You are not registered for this event.");

  const linkToken = randomBytes(24).toString("base64url");
  const issued = { issuedVia: "portal", issuedAt: FieldValue.serverTimestamp() };
  if (kind === "ticket") {
    await db.doc(`ticketAccess/${sha256(linkToken)}`).create({ eventSlug: slug, registrationId: entry.id, ...issued });
    return `/tickets/${linkToken}`;
  }
  if (kind === "invoice") {
    const invoiceNumber = entry.get("invoiceNumber");
    if (!invoiceNumber) throw new WorkflowError("No invoice was needed for this ticket.");
    await db.doc(`invoiceAccess/${sha256(linkToken)}`).create({ invoiceNumber, ...issued });
    return `/invoices/${linkToken}`;
  }
  if (kind === "receipt") {
    const receiptNumber = entry.get("receiptNumber");
    if (!receiptNumber) throw new WorkflowError("There is no receipt yet. It is issued once Finance confirms your payment.");
    await db.doc(`receiptAccess/${sha256(linkToken)}`).create({ receiptNumber, ...issued });
    return `/receipts/${linkToken}`;
  }
  throw new WorkflowError("Choose a document.");
}
