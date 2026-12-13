import assert from "node:assert/strict";
import { test } from "node:test";
import {
  matchLine, quotedInvoiceNumber, readAmount, readStatement, readStatementDate,
} from "../src/features/reconciliation/model.ts";

const today = "2027-04-30";

test("dates are read day first, with or without a time", () => {
  assert.equal(readStatementDate("2027-04-03"), "2027-04-03");
  assert.equal(readStatementDate("03/04/2027"), "2027-04-03");
  assert.equal(readStatementDate("3-4-2027 14:05:33"), "2027-04-03");
  assert.equal(readStatementDate("03.04.2027"), "2027-04-03");
  assert.equal(readStatementDate("03-Apr-2027"), "2027-04-03");
  assert.equal(readStatementDate("3 April 2027 09:15"), "2027-04-03");
  assert.equal(readStatementDate("2027-04-03T10:00:00"), "2027-04-03");
  assert.equal(readStatementDate("31/02/2027"), null);
  assert.equal(readStatementDate("04/03/27"), null, "two-digit years are ambiguous");
  assert.equal(readStatementDate(""), null);
});

test("amounts are whole shillings, negative for money out", () => {
  assert.equal(readAmount("450,000"), 450000);
  assert.equal(readAmount("UGX 450000.00"), 450000);
  assert.equal(readAmount(" 1 500 "), 1500);
  assert.equal(readAmount("+200,000"), 200000);
  assert.equal(readAmount("-5,000"), -5000);
  assert.equal(readAmount("(1,500)"), -1500);
  assert.equal(readAmount("12,000 CR"), 12000);
  assert.equal(readAmount("12,000DR"), -12000);
  assert.equal(readAmount("450000.50"), null, "shillings have no cents");
  assert.equal(readAmount("abc"), null);
  assert.equal(readAmount(""), null);
});

test("invoice numbers are found however they were typed", () => {
  assert.equal(quotedInvoiceNumber("Payment for INV-2027-000042 thanks"), "INV-2027-000042");
  assert.equal(quotedInvoiceNumber("inv2027000042"), "INV-2027-000042");
  assert.equal(quotedInvoiceNumber("INV 2027 000042"), "INV-2027-000042");
  assert.equal(quotedInvoiceNumber("INV-27-42"), null);
  assert.equal(quotedInvoiceNumber("subscription"), null);
});

test("an MTN-style export is read, skipping money out and reporting unreadable lines", () => {
  const csv = [
    "Account statement,,,,,",
    "Period,01/04/2027 - 30/04/2027,,,,",
    "",
    "Transaction ID,Date,From Name,Amount,Message,Balance",
    '1001,03/04/2027 09:12,Okello Ruth,"450,000",INV-2027-000042,1000000',
    "1002,04/04/2027,Agaba Tom,-20000,Withdrawal,980000",
    "1003,05/04/2027,Agaba Tom,abc,,980000",
    "1004,06/05/2027,Agaba Tom,1000,,981000",
    "1001,07/04/2027,Okello Ruth,450000,again,1431000",
    "1005,08/04/2027,Example Audit Ltd,650000,Subscription,2081000",
    "Total,,,,,2081000",
  ].join("\n");
  const statement = readStatement(csv, today);
  assert.deepEqual(statement.lines.map(l => [l.row, l.reference, l.paidOn, l.amountUgx, l.quotedInvoice]), [
    [5, "1001", "2027-04-03", 450000, "INV-2027-000042"],
    [10, "1005", "2027-04-08", 650000, null],
  ]);
  assert.equal(statement.lines[1].payer, "Example Audit Ltd");
  assert.equal(statement.outgoing, 1);
  assert.deepEqual(statement.problems.map(p => [p.row, p.problem]),
    [[7, "bad_amount"], [8, "future_date"], [9, "repeated_in_file"], [11, "bad_date"]]);
  assert.deepEqual(statement.period, { from: "2027-04-03", to: "2027-04-08" });
});

test("a bank export with separate credit and debit columns", () => {
  const csv = [
    "Posting Date,Value Date,Description,Debit,Credit,Bank Reference,Balance",
    "01-Apr-2027,01-Apr-2027,Charges,5000,,FT001,100",
    "02-Apr-2027,02-Apr-2027,EFT INV2027000050 Example Audit,,500000,FT002,500100",
  ].join("\n");
  const statement = readStatement(csv, today);
  assert.equal(statement.outgoing, 1);
  assert.deepEqual(statement.lines.map(l => [l.reference, l.amountUgx, l.quotedInvoice]), [["FT002", 500000, "INV-2027-000050"]]);
});

test("files without the needed columns are refused", () => {
  assert.throws(() => readStatement("Name,Phone\nA,B", today), /date, transaction reference and amount/);
  assert.throws(() => readStatement("", today), /Choose a statement/);
  assert.throws(() => readStatement("x".repeat(2_000_001), today), /too large/);
});

test("matching lines to invoices", () => {
  const line = { row: 2, paidOn: "2027-04-03", reference: "1001", amountUgx: 450000, payer: "Okello Ruth", details: "", quotedInvoice: "INV-2027-000042" };
  const invoice = { number: "INV-2027-000042", status: "unpaid", totalUgx: 450000, billTo: "Ruth Okello", pending: false };
  assert.deepEqual(matchLine(line, { invoiceNumber: "INV-2027-000042", amountUgx: 450000 }, invoice, []),
    { kind: "recorded", invoiceNumber: "INV-2027-000042", amountDiffers: false });
  assert.equal(matchLine(line, { invoiceNumber: "INV-2027-000042", amountUgx: 400000 }, invoice, []).amountDiffers, true);
  assert.deepEqual(matchLine(line, null, invoice, []), { kind: "match", invoiceNumber: "INV-2027-000042", billTo: "Ruth Okello" });
  assert.match(matchLine(line, null, { ...invoice, totalUgx: 650000 }, []).reason, /invoice total is UGX 650,000/);
  assert.match(matchLine(line, null, { ...invoice, status: "paid" }, []).reason, /already paid/);
  assert.match(matchLine(line, null, { ...invoice, status: "cancelled" }, []).reason, /cancelled/);
  assert.match(matchLine(line, null, { ...invoice, pending: true }, []).reason, /awaiting approval/);
  assert.deepEqual(matchLine(line, null, null, [invoice]), { kind: "unmatched" }, "a quoted number that does not exist is not guessed");

  // No invoice quoted: suggest only a single unpaid invoice of the amount whose name shares a word with the payer.
  const plain = { ...line, quotedInvoice: null };
  const other = { ...invoice, number: "INV-2027-000043", billTo: "Tom Agaba" };
  assert.deepEqual(matchLine(plain, null, null, [invoice, other]), { kind: "suggested", invoiceNumber: "INV-2027-000042", billTo: "Ruth Okello" });
  assert.deepEqual(matchLine(plain, null, null, [invoice, { ...other, billTo: "Ruth Nakato" }]), { kind: "unmatched" }, "two candidates: no guess");
  assert.deepEqual(matchLine(plain, null, null, [{ ...invoice, totalUgx: 1 }]), { kind: "unmatched" });
  assert.deepEqual(matchLine({ ...plain, payer: "Unknown" }, null, null, [invoice]), { kind: "unmatched" });
  const company = { ...invoice, billTo: "Example Audit Ltd" };
  assert.deepEqual(matchLine({ ...plain, payer: "", details: "CASH DEPOSIT AUDIT LTD" }, null, null, [company]), { kind: "unmatched" },
    "common words like Ltd, Audit and Deposit do not identify a payer");
  assert.equal(matchLine({ ...plain, payer: "", details: "DEPOSIT BY EXAMPLE AUDIT LTD" }, null, null, [company]).kind, "suggested");
});
