import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { test } from "node:test";
import { initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { assignRoles, portalLinkFor } from "../support/staff.mjs";
import { addMemberWithEmail } from "../support/events.mjs";
import { assertFitsViewport, signInAs, startAppAndBrowser } from "../support/browser.mjs";

const run = randomUUID().slice(0, 8);
const password = randomUUID();

test("Finance and Membership import old-system history, and the member sees it in the portal", { timeout: 240000 }, async t => {
  const app = initializeApp({ projectId: "demo-iia-uganda" }, "browser-history-" + run);
  const account = async (label, roles) => {
    const email = `${label}-${run}@example.test`;
    const { uid } = await getAuth(app).createUser({ email, password });
    await assignRoles(app, uid, email, roles);
    return email;
  };
  const finance = await account("finance", { financeOfficer: null });
  const officer = await account("membership", { membershipOfficer: null });
  const member = `rose-${run}@example.test`;
  await addMemberWithEmail(app, { globalId: "GR-" + run, email: member, name: "Rose Namuli" });

  const { base, browser } = await startAppAndBrowser(t, 3110);
  await mkdir("test-results", { recursive: true });
  const errors = [];
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.on("pageerror", e => errors.push(e.message));
  page.setDefaultTimeout(15000);

  // Finance, desktop: preview shows what will happen, problems are listed, and the import runs once.
  const payments = [
    "erp_reference,paid_on,amount_ugx,purpose,global_member_id,email,payer_name,method,period,notes",
    `R1-${run},2025-06-12,"350,000",Annual subscription,GR-${run},,Rose Namuli,Bank,2025/26,`,
    `R2-${run},2024-05-14,200000,Annual Conference 2024,,${member},Rose Namuli,MTN Mobile Money,,`,
    `U1-${run},2024-03-01,50000,Training,,unknown-${run}@example.test,Unknown Payer,Cash,,`,
    `B1-${run},2024-02-31,ten,,,,,,,`,
  ].join("\n");
  await signInAs(page, base, finance, password);
  await page.getByRole("button", { name: "Payments", exact: true }).click();
  const erp = page.getByRole("region", { name: "Import EMiCros ERP payment history" });
  await erp.getByLabel("ERP payments CSV").setInputFiles({ name: "erp.csv", mimeType: "text/csv", buffer: Buffer.from(payments) });
  await erp.getByRole("button", { name: "Preview file" }).click();
  const tile = name => erp.locator(".report-tile").filter({ hasText: name }).locator(".report-value");
  await erp.getByRole("button", { name: "Import 3 new rows" }).waitFor();
  assert.equal(await tile("With problems").textContent(), "1");
  assert.equal(await tile("Not yet linked to a member").textContent(), "1");
  const problem = erp.getByRole("list", { name: "Rows with problems" }).getByRole("listitem");
  await problem.getByText(/Payment date is not a valid date/).waitFor();
  await problem.getByText(/Amount is not a whole number/).waitFor();
  await assertFitsViewport(page);
  await page.screenshot({ path: "test-results/history-erp-desktop.png", fullPage: true });
  await erp.getByRole("button", { name: "Import 3 new rows" }).click();
  await erp.getByRole("status").filter({ hasText: "Import complete: 3 added, 0 already present, 1 skipped with problems." }).waitFor();
  await erp.getByText(/3 added · 0 already present · 1 skipped/).waitFor();
  await erp.getByRole("button", { name: "Preview file" }).click();
  await erp.getByRole("status").filter({ hasText: "This file has already been imported." }).waitFor();
  await page.getByRole("button", { name: "Sign out" }).click();

  // Membership, phone: Hostalite attendance, including a malformed file.
  await page.setViewportSize({ width: 390, height: 844 });
  await signInAs(page, base, officer, password);
  await page.getByRole("button", { name: "Members", exact: true }).click();
  await page.getByRole("heading", { name: "Members", exact: true }).waitFor();
  const past = page.getByRole("region", { name: "Import Hostalite past event attendance" });
  await past.getByLabel("Past attendance CSV").setInputFiles({ name: "bad.csv", mimeType: "text/csv", buffer: Buffer.from("name,date\nA,B") });
  await past.getByRole("button", { name: "Preview file" }).click();
  await past.getByRole("alert").filter({ hasText: "Include one column each for event_title, event_date, full_name" }).waitFor();
  const attendance = [
    "event_title,event_date,full_name,email,global_member_id,organisation,attended,cpd_hours",
    `Annual Conference ${run},2024-05-15,Rose Namuli,${member},GR-${run},Audit Office,yes,12`,
    `Board Workshop ${run},2023-11-02,Rose Namuli,${member},GR-${run},Audit Office,no,`,
  ].join("\n");
  await past.getByLabel("Past attendance CSV").setInputFiles({ name: "hostalite.csv", mimeType: "text/csv", buffer: Buffer.from(attendance) });
  await past.getByRole("button", { name: "Preview file" }).click();
  await past.getByRole("button", { name: "Import 2 new rows" }).click();
  await past.getByRole("status").filter({ hasText: "Import complete: 2 added" }).waitFor();
  await assertFitsViewport(page);
  await past.screenshot({ path: "test-results/history-attendance-mobile.png" });
  await page.getByRole("button", { name: "Sign out" }).click();

  // The member signs in to the portal on the phone and sees both histories.
  await page.goto(base + "/portal");
  await page.getByLabel("Email address").fill(member);
  await page.getByRole("button", { name: "Email me a sign-in link" }).click();
  await page.getByRole("heading", { name: "Check your email" }).waitFor();
  let link = null;
  for (let i = 0; i < 40 && !link; i++) { link = (await portalLinkFor(app, member)).link; if (!link) await new Promise(r => setTimeout(r, 250)); }
  const url = new URL(link);
  await page.goto(base + url.pathname + url.search);
  await page.getByRole("heading", { name: "Rose Namuli" }).waitFor();
  const paid = page.getByRole("list", { name: "Payment history" }).getByRole("listitem");
  await paid.first().waitFor();
  assert.equal(await paid.count(), 2, "only Rose's payments");
  await paid.first().getByText("Annual subscription · 2025/26").waitFor();
  await paid.first().getByText("UGX 350,000").waitFor();
  const events = page.getByRole("list", { name: "Past events" }).getByRole("listitem");
  await events.first().getByText("Attended · 12 CPD hours").waitFor();
  await events.nth(1).getByText("Did not attend").waitFor();
  await assertFitsViewport(page);
  await page.screenshot({ path: "test-results/history-portal-mobile.png", fullPage: true });

  assert.deepEqual(errors, []);
});
