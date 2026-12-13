import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { getFirestore } from "firebase-admin/firestore";
import { adminApp } from "../../src/lib/firebase/admin.ts";
import { requestSignInLink } from "../../src/features/portal/service.ts";
import {
  issueLetter, letterByToken, myLetters, openMyLetter, recentLetters, verifyLetter, withdrawLetter,
} from "../../src/features/letters/service.ts";
import { addMemberWithEmail } from "../support/events.mjs";
import { idTokenFromLink, portalLinkFor, signInWith } from "../support/staff.mjs";

if (process.env.FIRESTORE_EMULATOR_HOST !== "127.0.0.1:8080" || process.env.FIREBASE_AUTH_EMULATOR_HOST !== "127.0.0.1:9099") {
  throw new Error("Run this suite using the documented Firebase emulators:exec command.");
}
process.env.FIREBASE_PROJECT_ID = "demo-iia-uganda";
process.env.SITE_URL = "https://members.example.test";
const run = randomUUID().slice(0, 8);
const app = adminApp();
const db = getFirestore(app);
const kampala = days => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Kampala" }).format(new Date(Date.now() + days * 864e5));
const tokenOf = path => path.split("/").pop();

async function memberToken(label, details) {
  const email = `${label}-${run}@example.test`;
  const memberId = await addMemberWithEmail(app, { globalId: `${label.toUpperCase()}-${run}`, email, name: `${label} ${run}`, ...details });
  await requestSignInLink(email);
  return { email, memberId, token: await idTokenFromLink(email, (await portalLinkFor(app, email)).link) };
}

test("a paid-up member gets a letter that anyone can verify until it is withdrawn", async () => {
  const validUntil = kampala(120);
  const member = await memberToken("lena", { status: "active", paidThrough: validUntil });
  assert.deepEqual((await myLetters(member.token)), { eligibility: { eligible: true, validUntil }, letters: [] });

  const first = await issueLetter(member.token, "  Human Resources,  Example Bank ");
  assert.equal(first.created, true);
  assert.match(first.letterNumber, /^GS-\d{4}-\d{5}$/);
  const again = await issueLetter(member.token, "Human Resources, Example Bank");
  assert.deepEqual([again.letterNumber, again.created], [first.letterNumber, false], "same addressee reopens the same letter");
  assert.notEqual(again.letterPath, first.letterPath);
  const general = await issueLetter(member.token, "");
  assert.notEqual(general.letterNumber, first.letterNumber, "a different addressee gets its own letter");

  const view = await letterByToken(tokenOf(first.letterPath));
  assert.deepEqual([view.name, view.globalId, view.addressee, view.validUntil, view.status],
    [`lena ${run}`, `LENA-${run}`, "Human Resources, Example Bank", validUntil, "valid"]);
  assert.match(view.code, /^[A-HJKMNP-Z2-9]{10}$/);
  assert.equal(view.verifyUrl, `https://members.example.test/verify?letter=${first.letterNumber}&code=${view.code}`);
  assert.equal(await letterByToken("x".repeat(32)), null);

  // Holder details are fixed at issue: a later edit does not change the letter.
  await db.doc(`members/${member.memberId}`).update({ name: "Changed Name" });
  const typed = `${view.code.slice(0, 5).toLowerCase()}-${view.code.slice(5)}`;
  const checked = await verifyLetter(first.letterNumber.toLowerCase(), typed);
  assert.deepEqual([checked.name, checked.status, checked.validUntil], [`lena ${run}`, "valid", validUntil]);
  const wrongCode = view.code.slice(0, 9) + (view.code.endsWith("A") ? "B" : "A");
  assert.equal(await verifyLetter(first.letterNumber, wrongCode), null);
  assert.equal(await verifyLetter("GS-1999-00001", view.code), null);
  assert.equal(await verifyLetter("nonsense", "nonsense"), null);

  // An older letter can be reopened, but only by its holder.
  assert.match(await openMyLetter(member.token, first.letterNumber), /^\/letters\/[\w-]{32}$/);
  const other = await memberToken("otto", { status: "active", paidThrough: validUntil });
  await assert.rejects(openMyLetter(other.token, first.letterNumber), /Choose a letter/);

  // Staff: Management sees letters but cannot withdraw; the Membership office can.
  const officer = await signInWith(app, "officer", { membershipOfficer: null }, run);
  const manager = await signInWith(app, "manager", { management: null }, run);
  const finance = await signInWith(app, "finance", { financeOfficer: null }, run);
  const listed = await recentLetters(manager.token);
  assert.equal(listed.canWithdraw, false);
  assert.ok(listed.letters.some(l => l.number === first.letterNumber && l.status === "valid"));
  await assert.rejects(recentLetters(finance.token), /cannot view letters/);
  await assert.rejects(withdrawLetter(manager.token, first.letterNumber, "Issued in error"), /Only the Membership office/);
  await assert.rejects(withdrawLetter(officer.token, first.letterNumber, "no"), /reason of 5 to 300/);
  await withdrawLetter(officer.token, first.letterNumber, "Issued in error");
  await assert.rejects(withdrawLetter(officer.token, first.letterNumber, "Issued in error"), /already been withdrawn/);
  assert.equal((await verifyLetter(first.letterNumber, view.code)).status, "withdrawn");
  assert.equal((await letterByToken(tokenOf(again.letterPath))).status, "withdrawn");
  const mail = await db.collection("mail").where("to", "==", member.email).get();
  assert.match(mail.docs.find(d => d.get("category") === "letter.withdrawn").get("message.text"), /Reason: Issued in error/);
  const third = await issueLetter(member.token, "Human Resources, Example Bank");
  assert.equal(third.created, true, "a withdrawn letter is not reused");

  // Suspending the member withdraws every letter they hold.
  await db.doc(`members/${member.memberId}`).update({ status: "suspended" });
  assert.equal((await verifyLetter(general.letterNumber, (await letterByToken(tokenOf(general.letterPath))).code)).status, "withdrawn");
  assert.equal((await myLetters(member.token)).eligibility.eligible, false);
  await assert.rejects(issueLetter(member.token, ""), /suspended/);
});

test("members who are not paid up today are refused", async () => {
  const grace = await memberToken("gina", { status: "active", paidThrough: kampala(-10) });
  await assert.rejects(issueLetter(grace.token, ""), /once your subscription is renewed/);
  const undated = await memberToken("uri", { status: "active", paidThrough: null });
  await assert.rejects(issueLetter(undated.token, ""), /no record of your subscription payment/);
  const paid = await memberToken("pam", { status: "active", paidThrough: kampala(30) });
  await assert.rejects(issueLetter(paid.token, "x".repeat(121)), /120 characters/);
  const stranger = await signInWith(app, "stranger", {}, run);
  await assert.rejects(myLetters(stranger.token), /Sign in with the link|No member record/);
});
