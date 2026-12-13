import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { test } from "node:test";
import { initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { addMemberWithEmail } from "../support/events.mjs";
import { assignRoles, portalLinkFor } from "../support/staff.mjs";
import { assertFitsViewport, signInAs, startAppAndBrowser } from "../support/browser.mjs";

const run = randomUUID().slice(0, 8);
const password = randomUUID();

test("a member gets a letter of good standing, a third party verifies it, and the Membership office withdraws it", { timeout: 240000 }, async t => {
  const app = initializeApp({ projectId: "demo-iia-uganda" }, "browser-letters-" + run);
  const kampala = days => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Kampala" }).format(new Date(Date.now() + days * 864e5));
  const email = `irene-${run}@example.test`;
  await addMemberWithEmail(app, { globalId: "IR-" + run, email, name: "Irene Achieng", status: "active", paidThrough: kampala(150) });
  const { uid } = await getAuth(app).createUser({ email: `officer-${run}@example.test`, password });
  await assignRoles(app, uid, `officer-${run}@example.test`, { membershipOfficer: null });
  const { base, browser } = await startAppAndBrowser(t, 3117, { IIA_LETTER_SIGNATORY_NAME: "Jane Test", IIA_LETTER_SIGNATORY_TITLE: "Membership Manager" });
  await mkdir("test-results", { recursive: true });
  const errors = [];
  const watch = page => { page.on("pageerror", e => errors.push(e.message)); page.setDefaultTimeout(15000); return page; };

  // Member, desktop: request a letter addressed to an employer and open it.
  const page = watch(await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage());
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
  const panel = page.getByRole("region", { name: "Letter of good standing" });
  await panel.getByLabel("Addressed to (optional)").fill("Human Resources, Example Bank Ltd");
  await panel.getByRole("button", { name: "Get letter" }).click();
  await page.waitForURL(/\/letters\//);
  await page.getByRole("heading", { name: "Letter of good standing" }).waitFor();
  await page.getByText("To: Human Resources, Example Bank Ltd").waitFor();
  await page.getByText(/This is to confirm that Irene Achieng/).waitFor();
  await page.getByText("Jane Test").waitFor();
  const verification = page.getByRole("region", { name: "Verification" });
  const number = (await verification.locator("dd").nth(0).textContent()).trim();
  const code = (await verification.locator("dd").nth(1).textContent()).trim();
  assert.match(number, /^GS-\d{4}-\d{5}$/);
  assert.match(code, /^[A-Z2-9]{5}-[A-Z2-9]{5}$/);
  await assertFitsViewport(page);
  await page.screenshot({ path: "test-results/letter-desktop.png", fullPage: true });
  await page.goBack();
  await page.getByRole("list", { name: "Your letters" }).getByRole("button", { name: `Open ${number}` }).waitFor();

  // Third party, phone: a wrong code is refused; the right one, typed by hand, confirms the letter.
  const verifier = watch(await (await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })).newPage());
  await verifier.goto(base + "/verify");
  await verifier.getByLabel("Letter or certificate number").fill(number);
  await verifier.getByLabel("Verification code").fill("AAAAA-AAAAA");
  await verifier.getByRole("button", { name: "Check", exact: true }).click();
  await verifier.getByRole("alert").filter({ hasText: "Nothing matches that number and code" }).waitFor();
  await verifier.getByLabel("Verification code").fill(code.toLowerCase());
  await verifier.getByRole("button", { name: "Check", exact: true }).click();
  const result = verifier.getByRole("region", { name: "Verification result" });
  await result.getByText("IIA Uganda issued this letter and it is valid.").waitFor();
  await result.getByText("Irene Achieng").waitFor();
  await assertFitsViewport(verifier);
  await verifier.screenshot({ path: "test-results/letter-verify-mobile.png", fullPage: true });

  // Membership officer, phone: withdraw the letter with a reason.
  const officer = watch(await (await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })).newPage());
  await signInAs(officer, base, `officer-${run}@example.test`, password);
  await officer.getByRole("button", { name: "Members", exact: true }).click();
  const letters = officer.getByRole("region", { name: "Letters of good standing" });
  const row = letters.getByRole("listitem").filter({ hasText: number });
  await row.getByRole("button", { name: "Withdraw…" }).click();
  await row.getByLabel(`Reason for withdrawing ${number}`).fill("Issued to the wrong employer");
  await row.getByRole("button", { name: "Withdraw letter" }).click();
  await officer.getByRole("status").filter({ hasText: `Letter ${number} withdrawn` }).waitFor();
  const after = officer.getByRole("region", { name: "Letters of good standing" }).getByRole("listitem").filter({ hasText: number });
  await after.getByText("Withdrawn: Issued to the wrong employer").waitFor();
  await assertFitsViewport(officer);
  await after.scrollIntoViewIfNeeded();
  await officer.screenshot({ path: "test-results/letters-staff-mobile.png" });

  // The QR link now reports the letter withdrawn.
  await verifier.goto(`${base}/verify?letter=${number}&code=${code.replace("-", "")}`);
  await verifier.getByRole("region", { name: "Verification result" }).getByText("IIA Uganda has withdrawn this letter.", { exact: false }).waitFor();

  // The member, now at phone width, sees the letter marked withdrawn and can still ask for another.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  const mine = page.getByRole("list", { name: "Your letters" }).getByRole("listitem").filter({ hasText: number });
  await mine.getByText("Withdrawn", { exact: true }).waitFor();
  await page.getByRole("region", { name: "Letter of good standing" }).getByRole("button", { name: "Get letter" }).waitFor();
  await assertFitsViewport(page);
  await page.getByRole("region", { name: "Letter of good standing" }).screenshot({ path: "test-results/letters-portal-mobile.png" });

  assert.deepEqual(errors, []);
});
