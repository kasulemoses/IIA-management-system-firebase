import assert from "node:assert/strict";
import { test } from "node:test";
import { matchKeys, readAmount, readAttended, readHistoryRows, sameHistory } from "../src/features/history/model.ts";

test("amounts and attendance read the way old exports write them", () => {
  assert.equal(readAmount("150,000"), 150000);
  assert.equal(readAmount("UGX 150000"), 150000);
  for (const bad of ["", "0", "-5", "150000.50", "abc", "2000000000"]) assert.equal(readAmount(bad), null, bad);
  assert.equal(readAttended("Yes"), true);
  assert.equal(readAttended("no show"), false);
  assert.equal(readAttended(""), null);
  assert.equal(readAttended("maybe"), undefined);
});

test("ERP payment rows are checked, keyed by reference and flagged when repeated", () => {
  const csv = [
    "ERP_Reference,paid_on,amount_ugx,purpose,global_member_id,email,payer_name,method,period,notes",
    "ERP-1,2025-06-10,\"350,000\",Annual subscription,G-1,,Agnes Akello,Bank,2025/26,",
    "ERP-2,2025-02-30,abc,,,not-an-email,,,,",
    "ERP-1,2025-06-10,350000,Annual subscription,G-1,,Agnes Akello,Bank,2025/26,",
    "ERP-3,2024-05-01,200000,Conference,,PAYER@Example.test,Payer,MTN,,",
  ].join("\n");
  const rows = readHistoryRows("payments", csv);
  assert.equal(rows.length, 4);
  assert.deepEqual(rows[0].issues, []);
  assert.equal(rows[0].record.amountUgx, 350000);
  assert.deepEqual(rows[1].issues.sort(), ["invalid_amount", "invalid_email", "invalid_paid_on", "missing_purpose"]);
  assert.deepEqual(rows[2].issues, ["repeated_in_file"]);
  assert.equal(rows[2].key, rows[0].key);
  assert.equal(rows[3].record.email, "payer@example.test");
  assert.deepEqual(matchKeys(rows[0].record), { globalId: "G-1", matchEmail: null });
  assert.deepEqual(matchKeys(rows[3].record), { globalId: null, matchEmail: "payer@example.test" });
  assert.equal(sameHistory({ ...rows[0].record, importId: "x" }, rows[0].record), true);
  assert.equal(sameHistory({ ...rows[0].record, amountUgx: 1 }, rows[0].record), false);
  assert.throws(() => readHistoryRows("payments", "erp_reference,amount_ugx\nX,1"), /paid_on, amount_ugx, purpose/);
  assert.throws(() => readHistoryRows("payments", "erp_reference,paid_on,amount_ugx,purpose\n\"unclosed,1,2,3"), /malformed/);
});

test("past attendance rows identify one person once per event", () => {
  const csv = [
    "event_title,event_date,full_name,email,global_member_id,organisation,attended,cpd_hours",
    "Annual Conference 2024,2024-05-15,Agnes Akello,agnes@example.test,,Audit Office,yes,12",
    "annual conference 2024,2024-05-15,Agnes A.,AGNES@example.test,,,no,",
    "Annual Conference 2024,2024-05-15,Peter Ssali,,,,,",
    "Workshop,2024-13-01,,,,,perhaps,500",
  ].join("\n");
  const rows = readHistoryRows("attendance", csv);
  assert.deepEqual(rows[0].issues, []);
  assert.equal(rows[0].record.attended, true);
  assert.equal(rows[0].record.cpdHours, 12);
  assert.deepEqual(rows[1].issues, ["repeated_in_file"], "same event and email, whatever the capitals");
  assert.deepEqual(rows[2].issues, []);
  assert.equal(rows[2].record.attended, null);
  assert.deepEqual(rows[3].issues.sort(), ["invalid_attended", "invalid_cpd_hours", "invalid_event_date", "missing_name"]);
});
