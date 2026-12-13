import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { test } from "node:test";
import { initializeApp } from "firebase-admin/app";
import { addMemberWithEmail, publishEvent } from "../support/events.mjs";
import { portalLinkFor } from "../support/staff.mjs";
import { assertFitsViewport, startAppAndBrowser } from "../support/browser.mjs";

const run = randomUUID().slice(0, 8);

test("members sign in with an emailed link and see their standing, details and event documents", { timeout: 180000 }, async t => {
  const app = initializeApp({ projectId: "demo-iia-uganda" }, "browser-portal-" + run);
  const active = `active-${run}@example.test`;
  const expired = `expired-${run}@example.test`;
  await addMemberWithEmail(app, { globalId: "GA-" + run, email: active, name: "Agnes Akello", paidThrough: "2027-06-30" });
  await addMemberWithEmail(app, { globalId: "GE-" + run, email: expired, name: "Edward Expired", status: "expired" });
  const slug = "portal-browser-" + run;
  await publishEvent(app, slug, { title: "Portal conference " + run });
  const { base, browser } = await startAppAndBrowser(t, 3108);
  const local = link => { const url = new URL(link); return base + url.pathname + url.search; };
  const latestLink = async email => {
    for (let i = 0; i < 40; i++) {
      const { link } = await portalLinkFor(app, email);
      if (link) return local(link);
      await new Promise(r => setTimeout(r, 250));
    }
    throw new Error("No sign-in link was queued for " + email);
  };
  await mkdir("test-results", { recursive: true });
  const errors = [];

  // Agnes registers for the event through the public form, with the email the register holds.
  const signup = await browser.newPage();
  await signup.goto(`${base}/events/${slug}/register`);
  await signup.getByRole("radio", { name: /^Member/ }).check();
  await signup.getByLabel("Full name").fill("Agnes Akello");
  await signup.getByLabel("Email", { exact: true }).fill(active);
  await signup.getByLabel("Phone", { exact: true }).fill("+256 772 000111");
  await signup.getByLabel("Organisation", { exact: true }).fill("Example Audit Ltd");
  await signup.getByLabel(/IIA membership number/).fill("GA-" + run);
  await signup.getByLabel("In person").check();
  await signup.getByLabel(/I confirm these details/).check();
  await signup.getByRole("button", { name: /^Register/ }).click();
  await signup.getByRole("link", { name: "View your ticket" }).waitFor({ timeout: 12000 });
  await signup.close();

  // Desktop: an address outside the register gets the same answer as a member's.
  const desktop = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await desktop.newPage();
  page.on("pageerror", e => errors.push(e.message));
  page.setDefaultTimeout(12000);
  await page.goto(base + "/");
  await page.getByRole("navigation", { name: "Site" }).getByRole("link", { name: "Member portal" }).click();
  await page.getByRole("heading", { name: "Member portal" }).waitFor();
  await page.getByLabel("Email address").fill(`nobody-${run}@example.test`);
  await page.getByRole("button", { name: "Email me a sign-in link" }).click();
  await page.getByRole("heading", { name: "Check your email" }).waitFor();
  await page.getByRole("button", { name: "Use a different email" }).click();
  await page.getByLabel("Email address").fill(active.toUpperCase());
  await page.getByRole("button", { name: "Email me a sign-in link" }).click();
  await page.getByRole("heading", { name: "Check your email" }).waitFor();

  // Opening the link on the same browser signs straight in and strips the code from the address.
  const activeLink = await latestLink(active);
  await page.goto(activeLink);
  await page.getByRole("heading", { name: "Agnes Akello" }).waitFor();
  assert.equal(new URL(page.url()).search, "", "the one-time code is removed from the address bar");
  const status = page.getByRole("region", { name: "Membership status" });
  await status.getByText("Active", { exact: true }).waitFor();
  await status.getByText("Paid through 30 June 2027").waitFor();
  const details = page.getByRole("region", { name: "Your details" });
  await details.getByText("GA-" + run).waitFor();
  await details.getByText("Example Audit Ltd").waitFor();
  const event = page.getByRole("listitem", { name: "Portal conference " + run });
  await event.getByText(/Member · UGX 150,000 · Awaiting payment/).waitFor();
  await event.getByRole("button", { name: /^Invoice / }).waitFor();
  assert.equal(await event.getByRole("button", { name: "Receipt" }).count(), 0, "no receipt before payment");
  await assertFitsViewport(page);
  await page.screenshot({ path: "test-results/portal-member-desktop.png", fullPage: true });

  await event.getByRole("button", { name: "Ticket" }).click();
  await page.waitForURL(/\/tickets\//);
  await page.getByText("Agnes Akello").first().waitFor();
  await page.goto(base + "/portal");
  await page.getByRole("heading", { name: "Agnes Akello" }).waitFor();
  await page.getByRole("button", { name: "Sign out" }).click();
  await page.getByRole("button", { name: "Email me a sign-in link" }).waitFor();

  // A used link explains what to do next.
  await page.goto(activeLink);
  await page.getByRole("heading", { name: "Confirm your email" }).waitFor();
  await page.getByLabel("Email address").fill(active);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByText("This sign-in link has expired or has already been used.").waitFor();

  // Phone, another device: the link asks which address it was sent to.
  await page.getByLabel("Email address").fill(expired);
  await page.getByRole("button", { name: "Email me a sign-in link" }).click();
  await page.getByRole("heading", { name: "Check your email" }).waitFor();
  const expiredLink = await latestLink(expired);
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const mobile = await phone.newPage();
  mobile.on("pageerror", e => errors.push(e.message));
  mobile.setDefaultTimeout(12000);
  await mobile.goto(expiredLink);
  await mobile.getByRole("heading", { name: "Confirm your email" }).waitFor();
  await mobile.getByLabel("Email address").fill(active);
  await mobile.getByRole("button", { name: "Sign in" }).click();
  await mobile.getByText("That is not the address this link was sent to.").waitFor();
  await mobile.getByLabel("Email address").fill(expired);
  await mobile.getByRole("button", { name: "Sign in" }).click();
  await mobile.getByRole("heading", { name: "Edward Expired" }).waitFor();
  await mobile.getByRole("region", { name: "Membership status" }).getByText("Expired", { exact: true }).waitFor();
  await mobile.getByText("Your membership needs renewing.").waitFor();
  await mobile.getByText(`You have no event registrations under ${expired}.`).waitFor();
  await mobile.getByText("Awaiting IIA Global registration").count().then(n => assert.equal(n, 0));
  await assertFitsViewport(mobile);
  await mobile.screenshot({ path: "test-results/portal-member-mobile.png", fullPage: true });

  // Signed-in state survives a reload.
  await mobile.reload();
  await mobile.getByRole("heading", { name: "Edward Expired" }).waitFor();

  assert.deepEqual(errors, []);
});
