import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { test } from "node:test";
import { initializeApp } from "firebase-admin/app";
import { portalLinkFor } from "../support/staff.mjs";
import { assertFitsViewport, startAppAndBrowser } from "../support/browser.mjs";

const run = randomUUID().slice(0, 8);
const pdf = name => ({ name, mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.7\n% browser test " + name) });
const jpeg = name => ({ name, mimeType: "image/jpeg", buffer: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 1, 2, 3]) });

test("an applicant signs in by email link, saves, uploads documents, submits and gets an invoice", { timeout: 240000 }, async t => {
  assert.equal(process.env.FIREBASE_STORAGE_EMULATOR_HOST, "127.0.0.1:9199");
  const app = initializeApp({ projectId: "demo-iia-uganda" }, "browser-applications-" + run);
  const { base, browser } = await startAppAndBrowser(t, 3113, { IIA_APPLICATION_FEE_UGX: "500000" });
  const local = link => { const url = new URL(link); return base + url.pathname + url.search; };
  const latestLink = async email => {
    for (let i = 0; i < 40; i++) {
      const { link } = await portalLinkFor(app, email, "application.signIn");
      if (link) return local(link);
      await new Promise(r => setTimeout(r, 250));
    }
    throw new Error("No application link was queued for " + email);
  };
  await mkdir("test-results", { recursive: true });
  const errors = [];

  // Desktop: Sarah asks for a link from the Join page and opens it in the same browser.
  const email = `sarah-${run}@example.test`;
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.on("pageerror", e => errors.push(e.message));
  page.setDefaultTimeout(15000);
  await page.goto(base + "/events");
  await page.getByRole("navigation", { name: "Site" }).getByRole("link", { name: "Join" }).click();
  await page.getByRole("heading", { name: "Apply for IIA Uganda membership" }).waitFor();
  await page.getByLabel("Email address").fill(email);
  await page.getByRole("button", { name: "Email me a link to apply" }).click();
  await page.getByRole("heading", { name: "Check your email" }).waitFor();
  await assertFitsViewport(page);
  await page.screenshot({ path: "test-results/apply-request-desktop.png", fullPage: true });
  await page.goto(await latestLink(email));
  const form = page.getByRole("heading", { name: "Apply for IIA Uganda membership", level: 1 });
  await form.waitFor();
  assert.equal(new URL(page.url()).search, "", "the one-time code is removed from the address bar");
  await page.getByText(`Joining fee of UGX 500,000`, { exact: false }).or(page.getByText("500,000")).first().waitFor();

  // A half-finished draft saves and is still there after a reload.
  await page.getByRole("textbox", { name: "Full legal name *" }).fill("Sarah Nakato");
  await page.getByRole("button", { name: "Save and continue later" }).click();
  await page.getByRole("status").filter({ hasText: /^Saved at/ }).waitFor();
  await page.reload();
  await form.waitFor();
  assert.equal(await page.getByRole("textbox", { name: "Full legal name *" }).inputValue(), "Sarah Nakato");

  // Submitting too early lists what is missing.
  await page.getByRole("button", { name: "Submit application" }).click();
  const problems = page.getByRole("alert").filter({ hasText: "things need attention" });
  await problems.getByText("Enter your date of birth.").waitFor();
  await problems.getByText("Upload your passport-size photo.").waitFor();

  // A PDF is refused as a photo; the right files upload.
  const slot = name => page.getByRole("listitem", { name });
  await slot("Passport-size photo").getByLabel(/Passport-size photo/).setInputFiles(pdf("photo.pdf"));
  await slot("Passport-size photo").getByRole("alert").filter({ hasText: "upload a JPEG or PNG file" }).waitFor();
  await slot("Passport-size photo").getByLabel(/Passport-size photo/).setInputFiles(jpeg("sarah.jpg"));
  await slot("Passport-size photo").getByText(/✓ sarah\.jpg/).waitFor();
  await slot("Highest academic certificate").getByLabel(/Highest academic certificate/).setInputFiles(pdf("degree.pdf"));
  await slot("Highest academic certificate").getByText(/✓ degree\.pdf/).waitFor();
  await slot("Supervisor's reference letter").getByLabel(/Supervisor's reference letter/).setInputFiles(pdf("reference.pdf"));
  await slot("Supervisor's reference letter").getByText(/✓ reference\.pdf/).waitFor();
  await slot("CV").getByLabel(/CV/).setInputFiles(pdf("cv.pdf"));
  await slot("CV").getByText(/✓ cv\.pdf/).waitFor();
  await slot("CV").getByRole("button", { name: "Remove" }).click();
  await slot("CV").getByText(/✓ cv\.pdf/).waitFor({ state: "detached" });

  const fill = async (name, value) => page.locator(`[name="${name}"]`).fill(value);
  await page.getByLabel("Title *", { exact: true }).fill("Ms");
  await fill("dateOfBirth", "1990-04-12");
  await fill("nationality", "Ugandan");
  await fill("idNumber", "CM90012345ABCD");
  await fill("phone", "+256 772 123456");
  await fill("address", "Plot 5, Kampala");
  await fill("employer", "Example Audit Ltd");
  await fill("jobTitle", "Internal auditor");
  await fill("experienceYears", "4");
  await fill("qualification", "BCom (Accounting)");
  await fill("institution", "Makerere University");
  await fill("graduationYear", "2012");
  await fill("refereeName", "John Okello");
  await fill("refereePosition", "Head of Audit");
  await fill("refereeOrganisation", "Example Audit Ltd");
  await fill("refereeEmail", `john-${run}@example.test`);
  await fill("refereePhone", "+256 700 111222");
  await page.getByRole("radio", { name: "No" }).check();
  for (const text of ["IIA Code of Ethics", "true and complete", "administer my membership", "service emails"]) {
    await page.getByRole("checkbox", { name: new RegExp(text) }).check();
  }
  await assertFitsViewport(page);
  await page.screenshot({ path: "test-results/apply-form-desktop.png", fullPage: true });
  await page.getByRole("button", { name: "Submit application" }).click();
  await page.getByRole("heading", { name: "Application submitted" }).waitFor();
  const invoiceLine = await page.getByText(/^Invoice INV-\d{4}-\d{6} · Awaiting payment$/).textContent();
  const invoiceNumber = invoiceLine.match(/INV-\d{4}-\d{6}/)[0];
  await page.screenshot({ path: "test-results/apply-submitted-desktop.png", fullPage: true });

  // The invoice opens, and the submitted application is reported the same way after a reload.
  await page.getByRole("link", { name: "View and print your invoice" }).click();
  await page.getByText(invoiceNumber).first().waitFor();
  await page.getByText("UGX 500,000").first().waitFor();
  await page.goto(base + "/apply");
  await page.getByRole("heading", { name: "Application submitted" }).waitFor();

  // Phone: a link opened on another device asks which address it was sent to.
  const other = `peter-${run}@example.test`;
  const requester = await browser.newPage();
  await requester.goto(base + "/apply");
  await requester.getByLabel("Email address").fill(other);
  await requester.getByRole("button", { name: "Email me a link to apply" }).click();
  await requester.getByRole("heading", { name: "Check your email" }).waitFor();
  await requester.close();
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const mobile = await phone.newPage();
  mobile.on("pageerror", e => errors.push(e.message));
  mobile.setDefaultTimeout(15000);
  await mobile.goto(await latestLink(other));
  await mobile.getByRole("heading", { name: "Confirm your email" }).waitFor();
  await mobile.getByLabel("Email address").fill(`someone-else-${run}@example.test`);
  await mobile.getByRole("button", { name: "Continue" }).click();
  await mobile.getByRole("alert").filter({ hasText: "not the address this link was sent to" }).waitFor();
  await mobile.getByLabel("Email address").fill(other);
  await mobile.getByRole("button", { name: "Continue" }).click();
  await mobile.getByRole("heading", { name: "Apply for IIA Uganda membership", level: 1 }).waitFor();
  await mobile.getByText(other).first().waitFor();
  await assertFitsViewport(mobile);
  await mobile.screenshot({ path: "test-results/apply-form-mobile.png", fullPage: true });

  // A used link does not work twice.
  const reused = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
  await reused.goto(await latestLink(other));
  await reused.getByLabel("Email address").fill(other);
  await reused.getByRole("button", { name: "Continue" }).click();
  await reused.getByRole("alert").filter({ hasText: "expired or has already been used" }).waitFor();
  await assertFitsViewport(reused);
  await reused.screenshot({ path: "test-results/apply-used-link-mobile.png", fullPage: true });

  assert.deepEqual(errors, []);
});
