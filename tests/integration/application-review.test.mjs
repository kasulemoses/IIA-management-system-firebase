import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { getFirestore } from "firebase-admin/firestore";
import { adminApp } from "../../src/lib/firebase/admin.ts";
import { myApplication, requestApplicationLink, saveApplication, submitApplication, uploadDocument } from "../../src/features/applications/service.ts";
import {
  applicationDetail, applicationDocument, approveApplication, globalExportCsv, listApplications, recommendApplication,
  rejectApplication, returnApplication, saveReview, sendBackToReview,
} from "../../src/features/applications/review-service.ts";
import { reviewChecks } from "../../src/features/applications/model.ts";
import { staffOverview } from "../../src/features/dashboard/service.ts";
import { approvePayment, recordPayment } from "../../src/features/payments/service.ts";
import { memberPortal } from "../../src/features/portal/service.ts";
import { idTokenFromLink, portalLinkFor, signInWith } from "../support/staff.mjs";
import { completeFields } from "../support/applications.mjs";

if (process.env.FIREBASE_STORAGE_EMULATOR_HOST !== "127.0.0.1:9199" || process.env.FIRESTORE_EMULATOR_HOST !== "127.0.0.1:8080") {
  throw new Error("Run this suite using the documented Firebase emulators:exec command.");
}
process.env.FIREBASE_PROJECT_ID = "demo-iia-uganda";
process.env.SITE_URL = "https://members.example.test";
process.env.IIA_APPLICATION_FEE_UGX = "500000";
const run = randomUUID().slice(0, 8);
const app = adminApp();
const db = getFirestore(app);
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Kampala" }).format(new Date());
const pdf = name => new File([new TextEncoder().encode("%PDF-1.7\n% " + name)], name);
const jpeg = name => new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 1])], name);
const allChecks = Object.fromEntries(Object.keys(reviewChecks).map(k => [k, true]));
const mailTo = async (to, category) => (await db.collection("mail").where("to", "==", to).get()).docs.filter(d => d.get("category") === category);

/** An applicant who has filled everything in and submitted. */
async function submittedApplicant(label, overrides = {}) {
  const email = `${label.toLowerCase()}-${run}@example.test`;
  await requestApplicationLink(email);
  const token = await idTokenFromLink(email, (await portalLinkFor(app, email, "application.signIn")).link);
  await saveApplication(token, { ...completeFields(), fullName: `${label} ${run}`, ...overrides });
  await uploadDocument(token, "photo", jpeg("photo.jpg"));
  await uploadDocument(token, "academicCertificate", pdf("degree.pdf"));
  await uploadDocument(token, "refereeLetter", pdf("reference.pdf"));
  const { invoiceNumber } = await submitApplication(token);
  const { uid } = await import("firebase-admin/auth").then(m => m.getAuth(app).getUserByEmail(email));
  return { email, token, id: uid, invoiceNumber };
}

test("Membership reviews, returns, recommends; Management approves after payment and the applicant becomes a member", async () => {
  const officer = await signInWith(app, "officer", { membershipOfficer: null }, run);
  const manager = await signInWith(app, "manager", { management: null }, run);
  const finance = await signInWith(app, "finance", { financeOfficer: null }, run);
  const outsider = await signInWith(app, "editor", { websiteEditor: null }, run);
  const both = await signInWith(app, "both", { membershipOfficer: null, management: null }, run);
  const applicant = await submittedApplicant("Grace");

  // Only Membership and Management see applications.
  await assert.rejects(listApplications(outsider.token, "review"), /cannot review membership applications/);
  await assert.rejects(applicationDetail(applicant.token, applicant.id), /cannot review/);
  const queue = await listApplications(officer.token, "review");
  assert.ok(queue.items.some(a => a.id === applicant.id && a.state === "submitted" && !a.paid && !a.overdue));
  assert.ok(queue.counts.review >= 1);
  assert.equal((await listApplications(officer.token, "x")).queue, "review", "an unknown queue falls back to To review");

  const detail = await applicationDetail(officer.token, applicant.id);
  assert.deepEqual(detail.can, { review: true, decide: false, reject: false });
  assert.deepEqual(detail.documents.map(d => d.kind), ["photo", "academicCertificate", "refereeLetter"]);
  const file = await applicationDocument(officer.token, applicant.id, "academicCertificate");
  assert.equal(file.bytes.toString().startsWith("%PDF"), true);
  await assert.rejects(applicationDocument(officer.token, applicant.id, "../x"), /Choose a document/);

  // The checklist saves; recommending needs every tick; Management cannot review.
  await saveReview(officer.token, applicant.id, { identity: true }, "Photo looks old");
  assert.equal((await applicationDetail(officer.token, applicant.id)).checks.identity, true);
  await assert.rejects(recommendApplication(officer.token, applicant.id, { identity: true }, ""), /Tick every check/);
  await assert.rejects(saveReview(manager.token, applicant.id, allChecks, ""), /Only the Membership office/);

  // Returned: the applicant is emailed, can edit, and resubmits without a second invoice.
  await assert.rejects(returnApplication(officer.token, applicant.id, "  "), /Write what the applicant needs to correct/);
  await returnApplication(officer.token, applicant.id, "Please upload a recent passport photo.");
  assert.equal((await mailTo(applicant.email, "application.returned")).length, 1);
  const returned = await myApplication(applicant.token);
  assert.deepEqual([returned.state, returned.returnNote], ["returned", "Please upload a recent passport photo."]);
  await uploadDocument(applicant.token, "photo", jpeg("new-photo.jpg"));
  await saveApplication(applicant.token, { ...completeFields(), fullName: `Grace ${run}`, jobTitle: "Senior internal auditor" });
  assert.equal((await myApplication(applicant.token)).state, "returned", "saving keeps it returned");
  const again = await submitApplication(applicant.token);
  assert.equal(again.invoiceNumber, applicant.invoiceNumber, "the same invoice is kept");
  assert.equal((await myApplication(applicant.token)).state, "submitted");
  const resubmitted = await applicationDetail(officer.token, applicant.id);
  assert.ok(resubmitted.waitingSince > resubmitted.submittedAt, "the 7 days restart from the corrected submission");
  await assert.rejects(returnApplication(officer.token, applicant.id + "x", "x"), /not available/);

  // Recommended → Management sends it back → recommended again.
  await recommendApplication(officer.token, applicant.id, allChecks, "All in order");
  assert.ok((await mailTo(manager.email, "application.recommended")).length >= 1, "Management is told");
  await assert.rejects(recommendApplication(officer.token, applicant.id, allChecks, ""), /moved on/);
  await sendBackToReview(manager.token, applicant.id, "Confirm the referee by phone.");
  const sentBack = await applicationDetail(officer.token, applicant.id);
  assert.deepEqual([sentBack.state, sentBack.sendBackNote, sentBack.checks.photo], ["submitted", "Confirm the referee by phone.", true]);
  await recommendApplication(officer.token, applicant.id, allChecks, "Referee confirmed");

  // Approval needs a second person and a paid fee.
  const forManager = await applicationDetail(manager.token, applicant.id);
  assert.deepEqual(forManager.can, { review: false, decide: true, reject: true });
  await assert.rejects(approveApplication(officer.token, applicant.id), /Only Management/);
  await assert.rejects(approveApplication(manager.token, applicant.id), /joining fee has not been paid/);
  const payment = await recordPayment(finance.token, {
    invoiceNumber: applicant.invoiceNumber, method: "mtn", reference: "AR-" + run, amountUgx: 500000, paidOn: today, notes: "",
  });
  await approvePayment(manager.token, payment.id);
  const { localId, memberId } = await approveApplication(manager.token, applicant.id);
  assert.match(localId, /^IIAU-\d{4}-\d{5}$/);
  const member = await db.doc(`members/${memberId}`).get();
  assert.deepEqual(
    [member.get("source"), member.get("sourceId"), member.get("status"), member.get("email"), member.get("organisation"), member.get("globalId")],
    ["application", localId, "active", applicant.email, "Example Audit Ltd", null]);
  const welcome = await mailTo(applicant.email, "application.approved");
  assert.equal(welcome.length, 1);
  assert.match(welcome[0].get("message.text"), /first annual subscription, which is billed separately/);
  const portal = await memberPortal(applicant.token);
  assert.deepEqual([portal.member?.name, portal.member?.status], [`Grace ${run}`, "active"], "the portal works for the new member straight away");
  const after = await myApplication(applicant.token);
  assert.deepEqual([after.state, after.localId], ["approved", localId]);
  await assert.rejects(approveApplication(manager.token, applicant.id), /moved on/);

  const history = (await applicationDetail(manager.token, applicant.id)).history.map(h => h.action).reverse();
  assert.deepEqual(history, ["submitted", "returned", "resubmitted", "recommended", "sentBack", "recommended", "approved"]);
  const decided = await listApplications(manager.token, "decided");
  assert.ok(decided.items.some(a => a.id === applicant.id && a.localId === localId));

  // Someone holding both roles still cannot decide what they recommended.
  const second = await submittedApplicant("Henry");
  await recommendApplication(both.token, second.id, allChecks, "");
  assert.equal((await applicationDetail(both.token, second.id)).can.decide, false);
  await assert.rejects(approveApplication(both.token, second.id), /different person/);
  await assert.rejects(rejectApplication(both.token, second.id, "No"), /different person/);

  // Management can decline with a reason the applicant is emailed.
  await assert.rejects(rejectApplication(officer.token, second.id, "No"), /Only Management/);
  await rejectApplication(manager.token, second.id, "Experience could not be confirmed.");
  const declined = await myApplication(second.token);
  assert.deepEqual([declined.state, declined.rejectionReason], ["rejected", "Experience could not be confirmed."]);
  const declinedMail = await mailTo(second.email, "application.rejected");
  assert.equal(declinedMail.length, 1);
  assert.match(declinedMail[0].get("message.text"), /invoice has been cancelled/);
  assert.equal((await db.doc(`invoices/${second.invoiceNumber}`).get()).get("status"), "cancelled", "an unpaid invoice cannot be paid after a decline");
  await assert.rejects(saveApplication(second.token, completeFields()), /can no longer be changed/);

  // The overview counts waiting applications for each role.
  const third = await submittedApplicant("Irene");
  const officerView = await staffOverview(officer.token);
  assert.ok(officerView.members.applications.toReview >= 1);
  assert.equal(officerView.members.applications.toDecide, null);
  const managerView = await staffOverview(manager.token);
  assert.equal(managerView.members.applications.toReview, null);
  assert.equal(typeof managerView.members.applications.toDecide, "number");
  // Declining after the fee was paid leaves the invoice paid and asks Finance to refund.
  const paid = await recordPayment(finance.token, {
    invoiceNumber: third.invoiceNumber, method: "bank", reference: "AR3-" + run, amountUgx: 500000, paidOn: today, notes: "",
  });
  await approvePayment(manager.token, paid.id);
  await rejectApplication(manager.token, third.id, "Not eligible yet.");
  assert.equal((await db.doc(`invoices/${third.invoiceNumber}`).get()).get("status"), "paid");
  assert.equal((await mailTo(finance.email, "application.refund")).length, 1);
  assert.match((await mailTo(third.email, "application.rejected"))[0].get("message.text"), /refunding your joining fee/);

  // The IIA Global file lists newly approved members once, then on request again.
  const first = await globalExportCsv(officer.token, false);
  assert.ok(first.csv.replace(/^\uFEFF/, "").startsWith("iia_uganda_reference,title,full_name,email"), "Excel-ready CSV with the agreed columns");
  assert.ok(first.csv.includes(localId));
  assert.ok(!first.csv.includes(`Henry ${run}`), "declined applicants are not sent");
  // Other suites may approve members meanwhile, so a second run either has nothing to send or leaves this member out.
  const repeat = await globalExportCsv(officer.token, false).catch(error => error);
  assert.ok(repeat instanceof Error ? /already been sent/.test(repeat.message) : !repeat.csv.includes(localId));
  assert.ok((await globalExportCsv(manager.token, true)).csv.includes(localId));
  await assert.rejects(globalExportCsv(outsider.token, false), /cannot review/);
});
