import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { test } from "node:test";
import { initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { assignRoles } from "../support/staff.mjs";
import { addMember, publishEvent } from "../support/events.mjs";
import { assertFitsViewport, signInAs, startAppAndBrowser } from "../support/browser.mjs";

const run = randomUUID().slice(0, 8);
const password = randomUUID();

test("a visitor registers, gets an invoice, and finance sees the registration", { timeout: 150000 }, async t => {
  const app = initializeApp({ projectId: "demo-iia-uganda" }, "browser-registration-" + run);
  const slug = "browser-conference-" + run;
  const title = "Browser conference " + run;
  await publishEvent(app, slug, { title, capacity: 50 });
  await publishEvent(app, "full-" + run, { title: "Full workshop " + run, capacity: 1, format: "inPerson", tickets: [
    { id: "t-free", name: "Open", audience: "everyone", priceUgx: 0 }] });
  await addMember(app, "BM-" + run, "active");
  const account = async (label, roles) => {
    const email = `${label}-${run}@example.test`;
    const { uid } = await getAuth(app).createUser({ email, password });
    await assignRoles(app, uid, email, roles);
    return email;
  };
  const finance = await account("finance", { financeOfficer: null });
  const editor = await account("editor", { websiteEditor: null });

  const { base, browser } = await startAppAndBrowser(t, 3102);
  const visitor = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  visitor.on("pageerror", e => errors.push(e.message));
  visitor.setDefaultTimeout(12000);
  await mkdir("test-results", { recursive: true });

  // From the event page to the form.
  await visitor.goto(`${base}/events/${slug}`);
  await visitor.getByRole("link", { name: "Register for this event" }).click();
  await visitor.waitForURL(`${base}/events/${slug}/register`);
  await visitor.getByRole("heading", { name: `Register: ${title}` }).waitFor();
  await assertFitsViewport(visitor);

  // Error state: a member ticket with an unknown membership number.
  await visitor.getByRole("radio", { name: /Member Members UGX 150,000/ }).check();
  await visitor.getByLabel("IIA membership number").fill("not-a-member");
  await visitor.getByLabel("Full name").fill("Grace Achieng");
  await visitor.getByLabel("Email", { exact: true }).fill(`grace-${run}@example.test`);
  await visitor.getByLabel("Phone", { exact: true }).fill("+256 772 000000");
  await visitor.getByLabel("Organisation", { exact: true }).fill("Example Assurance Ltd");
  await visitor.getByLabel("In person", { exact: true }).check();
  await visitor.getByLabel(/I confirm these details/).check();
  await visitor.getByRole("button", { name: "Register and get invoice" }).click();
  await visitor.getByRole("alert").filter({ hasText: "could not confirm active IIA Uganda membership" }).waitFor();
  await visitor.screenshot({ path: "test-results/registration-error-mobile.png", fullPage: true });

  // A valid member number succeeds; the invoice is addressed to the organisation.
  await visitor.getByLabel("IIA membership number").fill("BM-" + run);
  await visitor.getByLabel("Address the invoice to my organisation").check();
  await visitor.getByRole("button", { name: "Register and get invoice" }).click();
  await visitor.getByRole("heading", { name: "You are registered" }).waitFor();
  const invoiceNumber = (await visitor.locator("strong").filter({ hasText: /^INV-/ }).textContent()).trim();
  await visitor.getByRole("link", { name: "View and print your invoice" }).click();
  await visitor.getByRole("heading", { name: "Invoice", exact: true }).waitFor();
  await visitor.getByText(invoiceNumber, { exact: true }).first().waitFor();
  await visitor.getByText("Example Assurance Ltd").waitFor();
  // The total is visible without sideways scrolling at phone width.
  await visitor.locator("p").filter({ hasText: "Total due" }).filter({ hasText: "UGX 150,000" }).waitFor();
  await assertFitsViewport(visitor);
  await visitor.setViewportSize({ width: 1280, height: 900 });
  await visitor.screenshot({ path: "test-results/invoice-desktop.png", fullPage: true });
  await visitor.setViewportSize({ width: 390, height: 844 });
  await visitor.screenshot({ path: "test-results/invoice-mobile.png", fullPage: true });

  // Registering again with the same email is refused.
  await visitor.goto(`${base}/events/${slug}/register`);
  await visitor.getByRole("radio", { name: /Student/ }).check();
  await visitor.getByLabel("Full name").fill("Grace Achieng");
  await visitor.getByLabel("Email", { exact: true }).fill(`GRACE-${run}@example.test`);
  await visitor.getByLabel("Phone", { exact: true }).fill("+256 772 000000");
  await visitor.getByLabel("Online", { exact: true }).check();
  await visitor.getByLabel(/I confirm these details/).check();
  await visitor.getByRole("button", { name: "Register", exact: true }).click();
  await visitor.getByRole("alert").filter({ hasText: "already registered" }).waitFor();

  // Free ticket on a one-place event, then the full state.
  await visitor.goto(`${base}/events/full-${run}/register`);
  await visitor.getByLabel("Full name").fill("Peter Okello");
  await visitor.getByLabel("Email", { exact: true }).fill(`peter-${run}@example.test`);
  await visitor.getByLabel("Phone", { exact: true }).fill("+256 701 000000");
  await visitor.getByLabel(/I confirm these details/).check();
  await visitor.getByRole("button", { name: "Register", exact: true }).click();
  await visitor.getByText("No payment is needed for this ticket.", { exact: false }).waitFor();
  await visitor.goto(`${base}/events/full-${run}/register`);
  await visitor.getByRole("status").filter({ hasText: "fully booked" }).waitFor();

  // Staff: the website editor has no registrations view; finance does.
  const staff = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  staff.on("pageerror", e => errors.push(e.message));
  staff.setDefaultTimeout(12000);
  await signInAs(staff, base, editor, password);
  await staff.getByRole("heading", { name: "Event workspace" }).waitFor();
  assert.equal(await staff.getByRole("button", { name: "Registrations" }).count(), 0);
  await staff.getByRole("button", { name: "Sign out" }).click();

  await signInAs(staff, base, finance, password);
  await staff.getByRole("button", { name: "Registrations", exact: true }).click();
  await staff.getByRole("heading", { name: "Registrations" }).waitFor();
  await staff.getByRole("button", { name: title }).click();
  await staff.getByText("1 of 50 places taken").waitFor();
  const row = staff.getByRole("listitem").filter({ hasText: "Grace Achieng" });
  await row.getByText("Awaiting payment").waitFor();
  await row.getByText(invoiceNumber).waitFor();
  await row.getByText(/verified/).waitFor();
  await staff.screenshot({ path: "test-results/registrations-desktop.png", fullPage: true });
  await staff.setViewportSize({ width: 390, height: 844 });
  await assertFitsViewport(staff);
  await staff.screenshot({ path: "test-results/registrations-mobile.png", fullPage: true });
  assert.deepEqual(errors, []);
});
