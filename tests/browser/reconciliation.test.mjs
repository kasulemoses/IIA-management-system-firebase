import assert from "node:assert/strict";
import { randomInt, randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { test } from "node:test";
import { initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import { assignRoles } from "../support/staff.mjs";
import { assertFitsViewport, signInAs, startAppAndBrowser } from "../support/browser.mjs";

const run = randomUUID().slice(0, 8);
const password = randomUUID();

test("Finance reconciles a bank statement: matched lines are recorded for approval, others are entered by hand", { timeout: 240000 }, async t => {
  const app = initializeApp({ projectId: "demo-iia-uganda" }, "browser-reconcile-" + run);
  const db = getFirestore(app);
  const staff = async (label, roles) => {
    const email = `${label}-${run}@example.test`;
    const { uid } = await getAuth(app).createUser({ email, password });
    await assignRoles(app, uid, email, roles);
    return email;
  };
  const finance = await staff("finance", { financeOfficer: null });
  const manager = await staff("manager", { management: null });
  const kampala = days => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Kampala" }).format(new Date(Date.now() + days * 864e5));
  const base = randomInt(100_000, 900_000);
  const inv = n => `INV-2092-${String(base + n).padStart(6, "0")}`;
  const invoice = (n, totalUgx, name) => db.doc(`invoices/${inv(n)}`).set({
    number: inv(n), status: "unpaid", totalUgx, currency: "UGX", issuedAt: new Date(),
    billTo: { name, organisation: null, email: `${run}-${n}@example.test` },
    lines: [{ description: "Test", quantity: 1, unitPriceUgx: totalUgx, amountUgx: totalUgx }], source: { type: "test" },
  });
  await Promise.all([invoice(1, 450000, "Ruth Okello"), invoice(2, 654321, "Example Audit Ltd")]);
  const ref = n => `FT${run.toUpperCase()}${n}`;
  const dmy = date => { const [y, m, d] = date.split("-"); return `${d}-${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][m - 1]}-${y}`; };
  const csv = [
    "Stanbic Bank Uganda,,,,,,",
    "Posting Date,Value Date,Description,Debit,Credit,Bank Reference,Balance",
    `${dmy(kampala(-2))},${dmy(kampala(-2))},EFT ${inv(1)} RUTH OKELLO,,"450,000.00",${ref(1)},1000000`,
    `${dmy(kampala(-2))},${dmy(kampala(-2))},Bank charges,"5,000.00",,${ref(2)},995000`,
    `${dmy(kampala(-1))},${dmy(kampala(-1))},DEPOSIT BY EXAMPLE AUDIT LTD,,"654,321.00",${ref(3)},1645000`,
    `${dmy(kampala(-1))},${dmy(kampala(-1))},CASH DEPOSIT MEMBERSHIP,,"99,000.00",${ref(4)},1744000`,
  ].join("\n");
  const { base: site, browser } = await startAppAndBrowser(t, 3118);
  await mkdir("test-results", { recursive: true });
  const errors = [];
  const watch = page => { page.on("pageerror", e => errors.push(e.message)); page.setDefaultTimeout(15000); return page; };

  // Finance officer, desktop.
  const page = watch(await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage());
  await signInAs(page, site, finance, password);
  await page.getByRole("button", { name: "Payments", exact: true }).click();
  const panel = page.getByRole("region", { name: "Reconcile a statement" });
  await panel.getByLabel("Statement").selectOption("bank");
  await panel.getByLabel("CSV file").setInputFiles({ name: "statement.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
  await panel.getByRole("button", { name: "Check statement" }).click();
  const summary = panel.getByRole("list", { name: "Statement summary" });
  await summary.getByText("Matches an invoice: 1").waitFor();
  await summary.getByText("Possible match: 1").waitFor();
  await summary.getByText("Outgoing lines left out: 1").waitFor();

  const line = n => panel.getByRole("listitem", { name: `Line ${n}` });
  await line(3).getByText(`${inv(1)} · Ruth Okello`).waitFor();
  assert.equal(await line(3).getByRole("checkbox").isChecked(), true, "matches are ticked");
  assert.equal(await line(5).getByRole("checkbox").isChecked(), false, "suggestions wait for a person");
  await line(5).getByRole("checkbox").check();
  // The unmatched cash deposit: Finance knows it was for invoice 2 although the amount is short.
  await line(6).getByLabel("Invoice for line 6").fill(inv(2));
  assert.equal(await line(6).getByRole("checkbox").isChecked(), true, "typing an invoice ticks the line");
  await assertFitsViewport(page);
  await panel.screenshot({ path: "test-results/reconcile-desktop.png" });
  await page.setViewportSize({ width: 390, height: 844 });
  await assertFitsViewport(page);
  await panel.screenshot({ path: "test-results/reconcile-review-mobile.png" });
  await page.setViewportSize({ width: 1280, height: 900 });

  await panel.getByRole("button", { name: "Record 3 payments (UGX 1,203,321)" }).click();
  // Both lines for invoice 2 are recorded; the second is flagged for Management (short, and another payment pending).
  await page.getByRole("status").filter({ hasText: "3 payments recorded from the statement. Each now awaits Management's approval." }).waitFor();
  await summary.getByText("Already recorded: 3").waitFor();
  await panel.getByText("Every incoming line is already recorded.").waitFor();

  // Phone width: the review still fits.
  await page.setViewportSize({ width: 390, height: 844 });
  await panel.getByLabel("Show lines already recorded").check();
  await line(3).getByText("Already recorded").waitFor();
  await assertFitsViewport(page);
  await panel.screenshot({ path: "test-results/reconcile-mobile.png" });

  // Management approves payments but does not reconcile.
  const managerPage = watch(await (await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })).newPage());
  await signInAs(managerPage, site, manager, password);
  await managerPage.getByRole("button", { name: "Payments", exact: true }).click();
  await managerPage.getByRole("heading", { name: "Payments", level: 1 }).waitFor();
  await managerPage.getByText(inv(1)).first().waitFor();
  assert.equal(await managerPage.getByRole("region", { name: "Reconcile a statement" }).count(), 0);

  assert.deepEqual(errors, []);
});
