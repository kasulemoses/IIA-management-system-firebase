import assert from "node:assert/strict";
import { randomInt, randomUUID } from "node:crypto";
import { test } from "node:test";
import { getFirestore } from "firebase-admin/firestore";
import { adminApp } from "../../src/lib/firebase/admin.ts";
import { approvePayment, recordPayment } from "../../src/features/payments/service.ts";
import { reconcileStatement, recordStatementLines } from "../../src/features/reconciliation/service.ts";
import { signInWith } from "../support/staff.mjs";

if (process.env.FIRESTORE_EMULATOR_HOST !== "127.0.0.1:8080" || process.env.FIREBASE_AUTH_EMULATOR_HOST !== "127.0.0.1:9099") {
  throw new Error("Run this suite using the documented Firebase emulators:exec command.");
}
process.env.FIREBASE_PROJECT_ID = "demo-iia-uganda";
process.env.SITE_URL = "https://members.example.test";
const run = randomUUID().slice(0, 8);
const app = adminApp();
const db = getFirestore(app);
const kampala = days => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Kampala" }).format(new Date(Date.now() + days * 864e5));
const dmy = date => date.split("-").reverse().join("/");
// Invoice numbers in a year no other suite uses, so this suite's invoices are its own.
const base = randomInt(100_000, 900_000);
const inv = n => `INV-2091-${String(base + n).padStart(6, "0")}`;
const ref = n => `MP${run.toUpperCase()}${n}`;

async function invoice(n, totalUgx, name, status = "unpaid") {
  await db.doc(`invoices/${inv(n)}`).set({
    number: inv(n), status, totalUgx, currency: "UGX", issuedAt: new Date(),
    billTo: { name, organisation: null, email: `${run}-${n}@example.test` },
    lines: [{ description: "Test", quantity: 1, unitPriceUgx: totalUgx, amountUgx: totalUgx }],
    source: { type: "test" },
  });
}

test("Finance reconciles an MTN statement against invoices and recorded payments", async () => {
  const finance = await signInWith(app, "finance", { financeOfficer: null }, run);
  const manager = await signInWith(app, "manager", { management: null }, run);
  await Promise.all([
    invoice(1, 450000, `Ruth Okello`),
    invoice(2, 650000, `Acme Audit`),
    invoice(3, 450000, `Paid Person`, "paid"),
    invoice(4, 312345, `Zebedee${run} Mukasa`),
    invoice(5, 100000, `Already Recorded`),
    invoice(6, 200000, `Missing From Statement`),
  ]);
  // Recorded by hand before the statement arrived: one on the statement, one not.
  await recordPayment(finance.token, { invoiceNumber: inv(5), method: "mtn", reference: ref(5), amountUgx: 100000, paidOn: kampala(-3), notes: "" });
  await recordPayment(finance.token, { invoiceNumber: inv(6), method: "mtn", reference: ref(6), amountUgx: 200000, paidOn: kampala(-2), notes: "" });

  const csv = [
    "Transaction ID,Date,From Name,Amount,Message",
    `${ref(1)},${dmy(kampala(-4))} 10:15,Okello Ruth,"450,000",${inv(1)}`,
    `${ref(2)},${dmy(kampala(-4))},Acme Audit,600000,${inv(2).replace(/-/g, "")}`,
    `${ref(3)},${dmy(kampala(-3))},Paid Person,450000,${inv(3)}`,
    `${ref(4)},${dmy(kampala(-3))},Zebedee${run} Mukasa,312345,subscription`,
    `${ref(5)},${dmy(kampala(-3))},Already Recorded,100000,`,
    `${ref(7)},${dmy(kampala(-1))},Stranger,70000,INV-2091-999999x`,
    `${ref(8)},${dmy(kampala(-1))},Withdrawal,-50000,`,
  ].join("\n");

  await assert.rejects(reconcileStatement(manager.token, "mtn", csv), /Finance officer access/);
  await assert.rejects(reconcileStatement(finance.token, "cash", csv), /Choose the kind of statement/);

  const preview = await reconcileStatement(finance.token, "mtn", csv);
  const kinds = Object.fromEntries(preview.lines.map(l => [l.reference, l.match]));
  assert.deepEqual(kinds[ref(1)], { kind: "match", invoiceNumber: inv(1), billTo: "Ruth Okello" });
  assert.deepEqual([kinds[ref(2)].kind, kinds[ref(2)].reason], ["check", "The invoice total is UGX 650,000"]);
  assert.deepEqual([kinds[ref(3)].kind, kinds[ref(3)].reason], ["check", "The invoice is already paid"]);
  assert.deepEqual(kinds[ref(4)], { kind: "suggested", invoiceNumber: inv(4), billTo: `Zebedee${run} Mukasa` });
  assert.deepEqual(kinds[ref(5)], { kind: "recorded", invoiceNumber: inv(5), amountDiffers: false });
  assert.deepEqual(kinds[ref(7)], { kind: "unmatched" });
  assert.equal(preview.outgoing, 1);
  assert.deepEqual(preview.period, { from: kampala(-4), to: kampala(-1) });
  const missing = preview.notOnStatement.filter(p => p.invoiceNumber.startsWith("INV-2091-"));
  assert.deepEqual(missing.map(p => [p.invoiceNumber, p.reference, p.status]), [[inv(6), ref(6), "pending"]]);

  // Record the match, the suggestion and the short payment; one bad pick is reported, not fatal.
  const rowOf = r => preview.lines.find(l => l.reference === r).row;
  const outcomes = await recordStatementLines(finance.token, "mtn", csv, [
    { row: rowOf(ref(1)), invoiceNumber: inv(1) },
    { row: rowOf(ref(4)), invoiceNumber: inv(4) },
    { row: rowOf(ref(2)), invoiceNumber: inv(2).toLowerCase() },
    { row: rowOf(ref(5)), invoiceNumber: inv(5) },
    { row: 99, invoiceNumber: inv(1) },
    { row: rowOf(ref(7)), invoiceNumber: "nonsense" },
  ]);
  assert.deepEqual(outcomes.map(o => o.ok), [true, true, true, false, false, false]);
  assert.deepEqual(outcomes[2].flags, ["Amount differs from the invoice total"]);
  assert.match(outcomes[3].message, /already been recorded against/);
  assert.match(outcomes[4].message, /not in the statement/);
  assert.match(outcomes[5].message, /Enter an invoice number/);

  const recorded = (await db.collection("payments").where("invoiceNumber", "==", inv(1)).get()).docs[0];
  assert.deepEqual([recorded.get("status"), recorded.get("amountUgx"), recorded.get("reference"), recorded.get("paidOn"), recorded.get("method")],
    ["pending", 450000, ref(1), kampala(-4), "mtn"]);
  assert.equal(recorded.get("notes"), `From MTN Mobile Money statement, line 2, paid by Okello Ruth.`);
  const activity = await db.collection("activityLog").where("action", "==", "statement.reconcile").get();
  assert.ok(activity.docs.some(d => d.get("actor.uid") === finance.uid && /Recorded 3 payments totalling UGX 1,362,345/.test(d.get("summary"))));

  // Recorded lines now show as such, and the usual second-person approval follows.
  const again = await reconcileStatement(finance.token, "mtn", csv);
  assert.deepEqual(again.lines.filter(l => [ref(1), ref(2), ref(4)].includes(l.reference)).map(l => l.match.kind), ["recorded", "recorded", "recorded"]);
  assert.equal(again.lines.find(l => l.reference === ref(2)).match.amountDiffers, false);
  await approvePayment(manager.token, recorded.id);
  assert.equal((await db.doc(`invoices/${inv(1)}`).get()).get("status"), "paid");
  await assert.rejects(recordStatementLines(finance.token, "mtn", csv, []), /Tick at least one line/);
});
