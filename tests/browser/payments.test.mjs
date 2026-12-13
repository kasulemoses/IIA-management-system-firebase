import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { test } from "node:test";
import { initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import { assignRoles } from "../support/staff.mjs";
import { publishEvent } from "../support/events.mjs";
import { assertFitsViewport, signInAs, startAppAndBrowser } from "../support/browser.mjs";

const run = randomUUID().slice(0, 8);
const password = randomUUID();

test("finance records a payment, management approves it, and the receipt is issued", { timeout: 180000 }, async t => {
  const app = initializeApp({ projectId: "demo-iia-uganda" }, "browser-payments-" + run);
  const slug = "pay-event-" + run;
  const title = "Payments forum " + run;
  await publishEvent(app, slug, { title, format: "inPerson" });
  const account = async (label, roles) => {
    const email = `${label}-${run}@example.test`;
    const { uid } = await getAuth(app).createUser({ email, password });
    await assignRoles(app, uid, email, roles);
    return email;
  };
  const finance = await account("finance", { financeOfficer: null });
  const manager = await account("manager", { management: null });

  const { base, browser } = await startAppAndBrowser(t, 3104);
  const errors = [];
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.on("pageerror", e => errors.push(e.message));
  page.setDefaultTimeout(12000);
  await mkdir("test-results", { recursive: true });

  // A participant registers and receives an invoice.
  await page.goto(`${base}/events/${slug}/register`);
  await page.getByRole("radio", { name: /Non-member/ }).check();
  await page.getByLabel("Full name").fill("Ruth Nambi");
  await page.getByLabel("Email", { exact: true }).fill(`ruth-${run}@example.test`);
  await page.getByLabel("Phone", { exact: true }).fill("+256 772 111111");
  await page.getByLabel(/I confirm these details/).check();
  await page.getByRole("button", { name: "Register and get invoice" }).click();
  const invoiceNumber = (await page.locator("strong").filter({ hasText: /^INV-/ }).textContent()).trim();
  const invoiceUrl = base + await page.getByRole("link", { name: "View and print your invoice" }).getAttribute("href");

  // Finance: a wrong amount is flagged; then the correct entry.
  await signInAs(page, base, finance, password);
  await page.getByRole("button", { name: "Payments", exact: true }).click();
  await page.getByRole("heading", { name: "Payments", exact: true }).waitFor();
  await page.getByLabel("Invoice number").fill(invoiceNumber.toLowerCase());
  await page.getByRole("button", { name: "Find invoice" }).click();
  await page.getByText("Total UGX 200,000").waitFor();
  await page.getByLabel("Payment method").selectOption({ label: "MTN Mobile Money" });
  await page.getByLabel("Transaction reference").fill("SHORT-" + run);
  await page.getByLabel("Amount received (UGX)").fill("150,000");
  await page.getByRole("button", { name: "Record payment" }).click();
  await page.getByRole("status").filter({ hasText: "flagged: Amount differs from the invoice total" }).waitFor();

  await page.getByLabel("Invoice number").fill(invoiceNumber);
  await page.getByRole("button", { name: "Find invoice" }).click();
  await page.getByText(/Already recorded: UGX 150,000/).waitFor();
  await page.getByLabel("Payment method").selectOption({ label: "Airtel Money" });
  await page.getByLabel("Transaction reference").fill("AT-" + run);
  await page.getByRole("button", { name: "Record payment" }).click();
  await page.getByRole("status").filter({ hasText: "flagged: Another payment for this invoice is awaiting approval" }).waitFor();
  const pending = page.getByRole("region", { name: /Awaiting approval/ });
  const own = pending.getByRole("listitem").filter({ hasText: "AT-" + run });
  await own.getByText("Waiting for a second person to approve.").waitFor();
  assert.equal(await page.getByRole("button", { name: /^Approve payment/ }).count(), 0);
  await page.screenshot({ path: "test-results/payments-finance-desktop.png", fullPage: true });
  await page.getByRole("button", { name: "Sign out" }).click();

  // Management: flagged entries can only be rejected; reject both, then approve a clean entry.
  await signInAs(page, base, manager, password);
  await page.getByRole("button", { name: "Payments", exact: true }).click();
  await page.getByRole("heading", { name: /Awaiting approval/ }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Record payment" }).count(), 0);
  for (const reference of ["SHORT-" + run, "AT-" + run]) {
    const item = page.getByRole("region", { name: /Awaiting approval/ }).getByRole("listitem").filter({ hasText: reference });
    assert.ok(await item.getByRole("button", { name: /^Approve payment/ }).isDisabled());
    await item.getByRole("button", { name: /^Reject payment/ }).click();
    await item.getByLabel("Reason for rejecting").fill("Entered for testing; amount or timing wrong");
    await item.getByRole("button", { name: "Confirm rejection" }).click();
    await page.getByRole("status").filter({ hasText: "rejected" }).waitFor();
    await item.waitFor({ state: "detached" });
  }
  await page.getByRole("button", { name: "Sign out" }).click();

  await signInAs(page, base, finance, password);
  await page.getByRole("button", { name: "Payments", exact: true }).click();
  await page.getByLabel("Invoice number").fill(invoiceNumber);
  await page.getByRole("button", { name: "Find invoice" }).click();
  await page.getByLabel("Payment method").selectOption({ label: "Bank transfer or deposit" });
  await page.getByLabel("Transaction reference").fill("BANK-" + run);
  await page.getByRole("button", { name: "Record payment" }).click();
  await page.getByRole("status").filter({ hasText: "It now needs approval by a second person." }).waitFor();
  await page.getByRole("button", { name: "Sign out" }).click();

  await signInAs(page, base, manager, password);
  await page.getByRole("button", { name: "Payments", exact: true }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  const clean = page.getByRole("region", { name: /Awaiting approval/ }).getByRole("listitem").filter({ hasText: "BANK-" + run });
  await assertFitsViewport(page);
  await page.screenshot({ path: "test-results/payments-approval-mobile.png", fullPage: true });
  await clean.getByRole("button", { name: /^Approve payment/ }).click();
  const status = await page.getByRole("status").filter({ hasText: /Receipt RCT-\d{4}-\d{6} has been issued/ }).textContent();
  const receiptNumber = status.match(/RCT-\d{4}-\d{6}/)[0];

  // Paid everywhere: registrations, invoice and the emailed receipt.
  await page.getByRole("button", { name: "Registrations", exact: true }).click();
  await page.getByRole("button", { name: title }).click();
  await page.getByRole("listitem").filter({ hasText: "Ruth Nambi" }).getByText("Paid", { exact: true }).waitFor();
  await page.goto(invoiceUrl);
  await page.getByText("This invoice has been paid.").waitFor();
  const mail = await getFirestore(app).collection("mail").where("message.subject", "==", `Payment received: ${invoiceNumber}`).get();
  const receiptPath = mail.docs[0].get("message.text").match(/\/receipts\/[A-Za-z0-9_-]{32}/)[0];
  await page.goto(base + receiptPath);
  await page.getByRole("heading", { name: "Official receipt" }).waitFor();
  await page.getByText(receiptNumber).first().waitFor();
  await page.getByText("BANK-" + run).waitFor();
  await page.getByText(manager).waitFor();
  await assertFitsViewport(page);
  await page.screenshot({ path: "test-results/receipt-mobile.png", fullPage: true });
  await page.goto(`${base}/receipts/${"z".repeat(32)}`);
  await page.getByRole("heading", { name: "Page unavailable" }).waitFor();
  assert.deepEqual(errors, []);
});
