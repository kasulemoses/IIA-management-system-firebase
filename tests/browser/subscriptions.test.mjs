import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { test } from "node:test";
import { initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { addMemberWithEmail } from "../support/events.mjs";
import { portalLinkFor } from "../support/staff.mjs";
import { assertFitsViewport, startAppAndBrowser } from "../support/browser.mjs";
import { membershipYear } from "../../src/features/subscriptions/model.ts";

const run = randomUUID().slice(0, 8);

test("a lapsed member renews from the portal and sees their membership extended once paid", { timeout: 240000 }, async t => {
  const app = initializeApp({ projectId: "demo-iia-uganda" }, "browser-subscriptions-" + run);
  const db = getFirestore(app);
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Kampala" }).format(new Date());
  const year = membershipYear(today);
  const email = `moses-${run}@example.test`;
  const memberId = await addMemberWithEmail(app, {
    globalId: "MO-" + run, email, name: "Moses Okello", status: "expired", paidThrough: `${year.start - 3}-05-31`,
  });
  const { base, browser } = await startAppAndBrowser(t, 3115);
  await mkdir("test-results", { recursive: true });
  const errors = [];
  const signIn = async page => {
    await page.goto(base + "/portal");
    await page.getByLabel("Email address").fill(email);
    await page.getByRole("button", { name: "Email me a sign-in link" }).click();
    await page.getByRole("heading", { name: "Check your email" }).waitFor();
    let link = null;
    for (let i = 0; i < 40 && !link; i++) {
      link = (await portalLinkFor(app, email)).link;
      if (!link) await new Promise(r => setTimeout(r, 250));
    }
    const url = new URL(link);
    await page.goto(base + url.pathname + url.search);
    await page.getByRole("heading", { name: "Moses Okello" }).waitFor();
  };

  // Desktop: the lapsed member sees this year's subscription plus reactivation, and gets one invoice.
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  page.on("pageerror", e => errors.push(e.message));
  page.setDefaultTimeout(15000);
  await signIn(page);
  const panel = page.getByRole("region", { name: `Subscription ${year.label}` });
  await panel.getByText(/Reactivation fee/).waitFor();
  await panel.getByText("UGX 650,000").waitFor();
  await assertFitsViewport(page);
  await page.screenshot({ path: "test-results/subscription-due-desktop.png", fullPage: true });
  await panel.getByRole("button", { name: `Renew for ${year.label}: get your invoice` }).click();
  await page.waitForURL(/\/invoices\//);
  await page.getByText(/Annual subscription/).first().waitFor();
  const invoiceNumber = (await page.getByText(/INV-\d{4}-\d{6}/).first().textContent()).match(/INV-\d{4}-\d{6}/)[0];
  await page.goBack();
  await page.getByRole("button", { name: `View invoice ${invoiceNumber}` }).waitFor();

  // Phone: after Finance confirms the payment the member is active and paid through 31 May.
  await db.doc(`members/${memberId}`).update({ status: "active", paidThrough: year.to });
  // The portal sends one link per address per minute, so the same signed-in session is checked at phone width.
  const mobile = page;
  await mobile.setViewportSize({ width: 390, height: 844 });
  await mobile.reload();
  await mobile.getByRole("heading", { name: "Moses Okello" }).waitFor();
  await mobile.getByRole("region", { name: "Membership status" }).getByText("Active", { exact: true }).waitFor();
  await mobile.getByText(/^Paid through 31 May/).waitFor();
  const opens = mobile.getByText(/Renewal for the next membership year opens on/);
  const next = mobile.getByRole("region", { name: `Subscription ${year.start + 1}/${String(year.start + 2).slice(-2)}` });
  await opens.or(next).first().waitFor();
  await assertFitsViewport(mobile);
  await mobile.screenshot({ path: "test-results/subscription-paid-mobile.png", fullPage: true });

  assert.deepEqual(errors, []);
});
