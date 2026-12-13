import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import { adminApp } from "../../src/lib/firebase/admin.ts";
import { importHistoryChunk, previewHistory, recentHistoryImports } from "../../src/features/history/service.ts";
import { memberPortal } from "../../src/features/portal/service.ts";
import { addMemberWithEmail } from "../support/events.mjs";
import { idToken, signInWith } from "../support/staff.mjs";

if (process.env.FIRESTORE_EMULATOR_HOST !== "127.0.0.1:8080" || process.env.FIREBASE_AUTH_EMULATOR_HOST !== "127.0.0.1:9099") {
  throw new Error("Run this suite using the documented Firebase emulators:exec command.");
}
process.env.FIREBASE_PROJECT_ID = "demo-iia-uganda";
const run = randomUUID().slice(0, 8);
const app = adminApp();
const db = getFirestore(app);

async function importAll(token, kind, csv) {
  const preview = await previewHistory(token, kind, csv);
  for (;;) {
    const step = await importHistoryChunk(token, kind, csv, preview.id);
    if (step.completed) return { preview, totals: step.totals };
  }
}

/** A signed-in member, as the portal sees them after email-link sign-in. */
async function memberToken(email) {
  const password = randomUUID();
  await getAuth(app).createUser({ email, password, emailVerified: true });
  return idToken(email, password);
}

test("Finance imports ERP payment history once, and members see their own payments in the portal", async () => {
  const finance = await signInWith(app, "finance", { financeOfficer: null }, run);
  const officer = await signInWith(app, "membership", { membershipOfficer: null }, run);
  const agnes = `agnes-${run}@example.test`;
  const peter = `peter-${run}@example.test`;
  await addMemberWithEmail(app, { globalId: "GH-A-" + run, email: agnes, name: "Agnes Akello" });
  await addMemberWithEmail(app, { globalId: "GH-P-" + run, email: peter, name: "Peter Ssali" });

  const header = "erp_reference,paid_on,amount_ugx,purpose,global_member_id,email,payer_name,method,period,notes";
  const rows = [
    `A1-${run},2025-06-10,"350,000",Annual subscription,GH-A-${run},,Agnes Akello,Bank,2025/26,`,
    `A2-${run},2024-05-20,200000,Annual Conference 2024,,${agnes},Agnes Akello,MTN,,`,
    // Peter's Global ID wins over Agnes's email: the row is his.
    `P1-${run},2025-07-01,350000,Annual subscription,GH-P-${run},${agnes},Peter Ssali,Bank,2025/26,`,
    `X1-${run},2023-01-05,50000,Training,,someone-${run}@example.test,Someone Else,Cash,,`,
    `BAD-${run},2025-02-30,0,,,,,,,`,
  ];
  // Enough filler rows to need two chunks, so a resumed import is exercised.
  for (let i = 0; i < 260; i++) rows.push(`F${i}-${run},2022-01-01,1000,Filler,,,,,,`);
  const csv = [header, ...rows].join("\n");

  await assert.rejects(previewHistory(officer.token, "payments", csv), /Finance officer access/);
  await assert.rejects(previewHistory(finance.token, "unknown", csv), /Choose what to import/);

  const first = await importAll(finance.token, "payments", csv);
  assert.deepEqual(first.preview.counts, { new: 264, existing: 0, problem: 1, unmatched: 261 });
  assert.deepEqual(first.preview.problems.map(p => p.row), [5]);
  assert.deepEqual(first.totals, { added: 264, existing: 0, skipped: 1 });

  // The same file again adds nothing; a changed amount for an imported reference is reported, never overwritten.
  const again = await previewHistory(finance.token, "payments", csv);
  assert.equal(again.completed, true);
  const changed = [header, `A1-${run},2025-06-10,999999,Annual subscription,GH-A-${run},,Agnes Akello,Bank,2025/26,`].join("\n");
  const changedPreview = await previewHistory(finance.token, "payments", changed);
  assert.deepEqual(changedPreview.counts, { new: 0, existing: 0, problem: 1, unmatched: 0 });
  assert.deepEqual(changedPreview.problems[0].issues, ["differs_from_earlier_import"]);
  await importAll(finance.token, "payments", changed);
  assert.equal((await db.collection("erpPayments").where("reference", "==", `A1-${run}`).get()).docs[0].get("amountUgx"), 350000);

  const view = await memberPortal(await memberToken(agnes));
  assert.deepEqual(view.history.payments.map(p => [p.reference, p.amountUgx]), [[`A1-${run}`, 350000], [`A2-${run}`, 200000]]);
  const peterView = await memberPortal(await memberToken(peter));
  assert.deepEqual(peterView.history.payments.map(p => p.reference), [`P1-${run}`]);

  const batches = await recentHistoryImports(finance.token, "payments");
  assert.ok(batches.some(b => b.id === first.preview.id && b.completed && b.totals.added === 264));
  const log = await db.collection("activityLog").where("target", "==", first.preview.id).get();
  assert.equal(log.size, 1);
  assert.equal(log.docs[0].get("action"), "history.import.payments");
});

test("Membership imports Hostalite attendance, and a member added later sees it", async () => {
  const officer = await signInWith(app, "membership2", { membershipOfficer: null }, run);
  const finance = await signInWith(app, "finance2", { financeOfficer: null }, run);
  const grace = `grace-${run}@example.test`;
  const csv = [
    "event_title,event_date,full_name,email,global_member_id,organisation,attended,cpd_hours",
    `Annual Conference ${run},2024-05-15,Grace Akello,${grace},,Audit Office,yes,12`,
    `Board Workshop ${run},2023-11-02,Grace Akello,${grace},,Audit Office,no,`,
    `Board Workshop ${run},2023-11-02,Walk In,,,,,`,
  ].join("\n");
  await assert.rejects(previewHistory(finance.token, "attendance", csv), /Membership officer access/);
  const { preview, totals } = await importAll(officer.token, "attendance", csv);
  assert.deepEqual(preview.counts, { new: 3, existing: 0, problem: 0, unmatched: 3 });
  assert.deepEqual(totals, { added: 3, existing: 0, skipped: 0 });

  // Grace joins the register after the import; her history is found by email.
  await addMemberWithEmail(app, { globalId: "GH-G-" + run, email: grace, name: "Grace Akello" });
  const view = await memberPortal(await memberToken(grace));
  assert.deepEqual(view.history.attendance.map(a => [a.eventTitle, a.attended, a.cpdHours]), [
    [`Annual Conference ${run}`, true, 12], [`Board Workshop ${run}`, false, null],
  ]);
  assert.deepEqual(view.history.payments, []);
});
