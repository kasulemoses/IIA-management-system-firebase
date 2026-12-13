import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { test } from "node:test";
import { getFirestore } from "firebase-admin/firestore";
import { adminApp } from "../../src/lib/firebase/admin.ts";
import { memberPortal, requestSignInLink } from "../../src/features/portal/service.ts";
import {
  approveProfileRequest, confirmEmailChange, listProfileRequests, rejectProfileRequest, updateMyProfile, withdrawMyRequest,
} from "../../src/features/portal/profile-service.ts";
import { searchRegister } from "../../src/features/members/register-service.ts";
import { addMemberWithEmail } from "../support/events.mjs";
import { idTokenFromLink, portalLinkFor, signInWith } from "../support/staff.mjs";

if (process.env.FIRESTORE_EMULATOR_HOST !== "127.0.0.1:8080" || process.env.FIREBASE_AUTH_EMULATOR_HOST !== "127.0.0.1:9099") {
  throw new Error("Run this suite using the documented Firebase emulators:exec command.");
}
process.env.FIREBASE_PROJECT_ID = "demo-iia-uganda";
const run = randomUUID().slice(0, 8);
const app = adminApp();
const db = getFirestore(app);
const sha256 = value => createHash("sha256").update(value).digest("hex");

async function memberSignIn(email) {
  await requestSignInLink(email);
  return idTokenFromLink(email, (await portalLinkFor(app, email)).link);
}
async function mailTo(email, category) {
  const mail = await db.collection("mail").where("to", "==", email).get();
  return mail.docs.filter(d => d.get("category") === category).map(d => d.get("message.text"));
}
const confirmTokenIn = text => new URL(text.match(/https?:\/\/\S+/)[0]).searchParams.get("confirmEmail");

test("members update contact details at once, and name and email changes wait for the Membership officer", async () => {
  const email = `profile-${run}@example.test`;
  const memberId = await addMemberWithEmail(app, { globalId: "GPR-" + run, email, name: "Brian Okello" });
  const token = await memberSignIn(email);
  const officer = await signInWith(app, "membership", { membershipOfficer: null }, run);
  const manager = await signInWith(app, "manager", { management: null }, run);
  const finance = await signInWith(app, "finance", { financeOfficer: null }, run);
  const details = { name: "Brian Okello", email, phone: "+256 772 000111", organisation: "Example Audit Ltd" };

  // Contact details change straight away and are kept in history.
  await assert.rejects(updateMyProfile(token, details), /Nothing has changed/);
  await assert.rejects(updateMyProfile(token, { ...details, phone: "ring me" }), /phone number/);
  const contact = await updateMyProfile(token, { ...details, phone: "+256 700 123 456", organisation: "Ministry of Finance" });
  assert.deepEqual(contact, { applied: ["phone", "organisation"], review: [], confirmationSentTo: null });
  let view = await memberPortal(token);
  assert.equal(view.member.phone, "+256 700 123 456");
  assert.equal(view.member.organisation, "Ministry of Finance");
  const history = await db.collection(`members/${memberId}/history`).get();
  assert.equal(history.size, 1);
  assert.deepEqual(history.docs[0].get("changes.phone"), { from: "+256 772 000111", to: "+256 700 123 456" });

  // A name change waits for review; Finance cannot see it and Management can see but not decide.
  details.phone = "+256 700 123 456"; details.organisation = "Ministry of Finance";
  const named = await updateMyProfile(token, { ...details, name: "Brian Okello Mukasa" });
  assert.deepEqual(named, { applied: [], review: ["name"], confirmationSentTo: null });
  assert.equal((await memberPortal(token)).member.name, "Brian Okello", "the name is unchanged until approved");
  assert.equal((await memberPortal(token)).request.state, "pendingReview");
  await assert.rejects(updateMyProfile(token, { ...details, name: "Another Name" }), /already have a name or email change waiting/);
  await assert.rejects(listProfileRequests(finance.token), /cannot review member records/);
  const forManager = await listProfileRequests(manager.token);
  assert.equal(forManager.canDecide, false);
  assert.ok(forManager.pending.some(r => r.memberId === memberId));
  await assert.rejects(approveProfileRequest(manager.token, memberId), /Membership officer access/);
  await assert.rejects(approveProfileRequest(token, memberId), /Membership officer access/, "a member cannot approve their own change");
  await assert.rejects(rejectProfileRequest(officer.token, memberId, " "), /Give a reason/);
  await rejectProfileRequest(officer.token, memberId, "Please send a copy of your ID to Membership first.");
  view = await memberPortal(token);
  assert.equal(view.request.state, "rejected");
  assert.equal(view.request.reason, "Please send a copy of your ID to Membership first.");
  assert.ok((await mailTo(email, "portal.profileDecision"))[0].includes("Please send a copy of your ID"));

  // Asked again and approved: the register and its search keys follow.
  await updateMyProfile(token, { ...details, name: "Brian Okello Mukasa" });
  await approveProfileRequest(officer.token, memberId);
  await assert.rejects(approveProfileRequest(officer.token, memberId), /no longer waiting/);
  assert.equal((await memberPortal(token)).member.name, "Brian Okello Mukasa");
  const found = await searchRegister(officer.token, "mukasa");
  assert.ok(found.items.some(m => m.id === memberId));
  details.name = "Brian Okello Mukasa";

  // A new email is confirmed from its inbox, then reviewed; the sign-in moves to it.
  const taken = `taken-${run}@example.test`;
  await addMemberWithEmail(app, { globalId: "GT-" + run, email: taken });
  await assert.rejects(updateMyProfile(token, { ...details, email: taken }), /already on another member's record/);
  const newEmail = `brian.new-${run}@example.test`;
  const moving = await updateMyProfile(token, { ...details, email: newEmail.toUpperCase() });
  assert.deepEqual(moving, { applied: [], review: ["email"], confirmationSentTo: newEmail });
  assert.equal((await memberPortal(token)).request.state, "awaitingEmail");
  assert.equal((await listProfileRequests(officer.token)).pending.some(r => r.memberId === memberId), false, "not reviewable before confirmation");
  const [confirmation] = await mailTo(newEmail, "portal.emailConfirm");
  await assert.rejects(confirmEmailChange("not-a-token"), /not valid/);
  await assert.rejects(confirmEmailChange("A".repeat(32)), /expired or has already been used/);
  assert.deepEqual(await confirmEmailChange(confirmTokenIn(confirmation)), { email: newEmail });
  await assert.rejects(confirmEmailChange(confirmTokenIn(confirmation)), /already been used/);
  await approveProfileRequest(officer.token, memberId);
  assert.equal((await db.doc(`memberEmails/${sha256(email)}`).get()).exists, false, "the old sign-in link is released");
  assert.equal((await db.doc(`memberEmails/${sha256(newEmail)}`).get()).get("memberId"), memberId);
  assert.deepEqual(await memberPortal(token), { email, member: null, events: [], history: { payments: [], attendance: [] }, request: null }, "the old address no longer opens the record");
  assert.ok((await mailTo(email, "portal.profileDecision")).some(t => t.includes(`now holds ${newEmail}`)), "the old address is told");
  const newToken = await memberSignIn(newEmail);
  assert.equal((await memberPortal(newToken)).member.email, newEmail);
  assert.equal((await db.collection(`members/${memberId}/history`).get()).size, 3);

  // A waiting change can be withdrawn; an unconfirmed email link stops working.
  await updateMyProfile(newToken, { ...details, email: newEmail, name: "B. O. Mukasa" });
  await withdrawMyRequest(newToken);
  assert.equal((await memberPortal(newToken)).request.state, "cancelled");
  await assert.rejects(withdrawMyRequest(newToken), /no change waiting/);
  const recent = await listProfileRequests(officer.token);
  assert.ok(recent.recent.some(r => r.memberId === memberId && r.state === "cancelled"));
  const activity = await db.collection("activityLog").where("target", "==", memberId).get();
  assert.deepEqual(activity.docs.map(d => d.get("action")).sort(),
    ["members.profile.approve", "members.profile.approve", "members.profile.reject"]);
});

test("profile changes need a member sign-in, and an officer cannot approve a change to their own record", async () => {
  const unverified = await signInWith(app, "unverified-profile", {}, run);
  await assert.rejects(updateMyProfile(unverified.token, { name: "X Y", email: unverified.email }), /Sign in with the link/);
  await assert.rejects(withdrawMyRequest(unverified.token), /Sign in with the link/);

  const officerEmail = `officer-member-${run}@example.test`;
  const memberId = await addMemberWithEmail(app, { globalId: "GO-" + run, email: officerEmail, name: "Olivia Officer" });
  const memberToken = await memberSignIn(officerEmail);
  await updateMyProfile(memberToken, { name: "Olivia Officer Nankya", email: officerEmail, phone: "+256 772 000111", organisation: "Example Audit Ltd" });
  // The same person, signed in with the same email, also holds Membership officer access.
  const { uid } = await (await import("firebase-admin/auth")).getAuth(app).getUserByEmail(officerEmail);
  const { assignRoles } = await import("../support/staff.mjs");
  await assignRoles(app, uid, officerEmail, { membershipOfficer: null });
  await assert.rejects(approveProfileRequest(memberToken, memberId), /Someone else must review/);
  await assert.rejects(approveProfileRequest(memberToken, "../x"), /Choose a request/);
});
