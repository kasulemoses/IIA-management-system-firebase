import { createHash } from "node:crypto";
import { getFirestore, Timestamp } from "firebase-admin/firestore";
import { toPublishedEvent } from "../../src/features/staff-events/model.ts";

/** Kampala wall-clock string `days` from now at the given hour, for event fields. */
export function kampalaLocal(days, hour = 9) {
  const date = new Date(Date.now() + days * 86_400_000);
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Kampala" }).format(date);
  return `${day}T${String(hour).padStart(2, "0")}:00`;
}

export function eventFields(overrides = {}) {
  return {
    title: "Registration test", description: "Fictional event.", format: "hybrid", venue: "Test hall, Kampala",
    onlineLink: "", startLocal: kampalaLocal(30, 9), endLocal: kampalaLocal(30, 17), registrationClosesLocal: "",
    cpdHours: 6, capacity: null, terms: "", contact: { name: "", email: "", phone: "" },
    tickets: [
      { id: "t-member", name: "Member", audience: "member", priceUgx: 150000 },
      { id: "t-guest", name: "Non-member", audience: "nonMember", priceUgx: 200000 },
      { id: "t-free", name: "Student", audience: "everyone", priceUgx: 0 },
    ],
    ...overrides,
  };
}

/** Writes a public event exactly as publishing does. */
export async function publishEvent(app, slug, overrides = {}) {
  const published = toPublishedEvent({ ...eventFields(overrides), slug, version: 1, publishedVersion: 1 });
  await getFirestore(app).doc(`publicEvents/${slug}`).set({
    ...published,
    startsAt: Timestamp.fromDate(published.startsAt),
    endsAt: Timestamp.fromDate(published.endsAt),
    registrationClosesAt: Timestamp.fromDate(published.registrationClosesAt),
  });
}

/** Adds a fictional member to the register the way the import does. */
export async function addMember(app, globalId, status) {
  const hash = value => createHash("sha256").update(value).digest("hex");
  const db = getFirestore(app);
  const memberId = hash(JSON.stringify(["global", "src-" + globalId]));
  await db.doc(`members/${memberId}`).set({ source: "global", sourceId: "src-" + globalId, globalId, name: "Test member", status });
  await db.doc(`memberGlobalIds/${hash(globalId)}`).set({ memberId });
}

/** Adds a fictional member with an email address, linked the way the import links it, so the portal can find them. */
export async function addMemberWithEmail(app, { globalId, email, status = "active", name = "Test member", paidThrough = null }) {
  const hash = value => createHash("sha256").update(value).digest("hex");
  const db = getFirestore(app);
  const memberId = hash(JSON.stringify(["global", "src-" + globalId]));
  await db.doc(`members/${memberId}`).set({
    source: "global", sourceId: "src-" + globalId, globalId, name, status, email, paidThrough,
    phone: "+256 772 000111", organisation: "Example Audit Ltd", category: "Professional",
  });
  await db.doc(`memberGlobalIds/${hash(globalId)}`).set({ memberId });
  await db.doc(`memberEmails/${hash(email)}`).set({ memberId });
  return memberId;
}
