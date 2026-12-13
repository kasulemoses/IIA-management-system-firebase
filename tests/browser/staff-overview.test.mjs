import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { test } from "node:test";
import { initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import { assignRoles } from "../support/staff.mjs";
import { addMemberWithEmail, kampalaLocal, publishEvent } from "../support/events.mjs";
import { assertFitsViewport, signInAs, startAppAndBrowser } from "../support/browser.mjs";

const run = randomUUID().slice(0, 8);
const password = randomUUID();

test("staff land on an overview limited to their roles, and jump from it to their work", { timeout: 240000 }, async t => {
  const app = initializeApp({ projectId: "demo-iia-uganda" }, "browser-overview-" + run);
  const account = async (label, roles) => {
    const email = `${label}-${run}@example.test`;
    const { uid } = await getAuth(app).createUser({ email, password });
    await assignRoles(app, uid, email, roles);
    return email;
  };
  const manager = await account("manager", { management: null });
  const finance = await account("finance", { financeOfficer: null });
  const officer = await account("membership", { membershipOfficer: null });
  const desk = await account("desk", { checkInStaff: null });
  const slug = "overview-ui-" + run;
  const title = "Overview conference " + run;
  await publishEvent(app, slug, { title, capacity: 120, startLocal: kampalaLocal(1, 9), endLocal: kampalaLocal(1, 17) });
  await getFirestore(app).doc(`eventRegistrations/${slug}`).set({ registered: 118 });
  const soon = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Kampala" }).format(new Date(Date.now() + 10 * 86_400_000));
  await addMemberWithEmail(app, { globalId: "OVB-" + run, email: `ovb-${run}@example.test`, paidThrough: soon });

  const { base, browser } = await startAppAndBrowser(t, 3111);
  await mkdir("test-results", { recursive: true });
  const errors = [];
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.on("pageerror", e => errors.push(e.message));
  page.setDefaultTimeout(15000);
  const section = name => page.getByRole("region", { name });
  const tile = (region, label) => region.locator(".report-tile").filter({ has: page.getByText(label, { exact: true }) }).locator(".report-value");

  // Management, desktop: every section, in the Overview tab that opens first.
  await signInAs(page, base, manager, password);
  await page.getByRole("heading", { name: "Overview", level: 1 }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Overview" }).getAttribute("aria-pressed"), "true");
  const members = section("Membership");
  assert.match(await tile(members, "All members").textContent(), /^[\d,]+$/);
  assert.ok(Number((await tile(members, "Expiring soon").textContent()).replace(/,/g, "")) >= 1);
  await tile(members, "Corrections awaiting approval").waitFor();
  assert.equal(await tile(members, "Import rows to review").count(), 0, "reviewing import rows is Membership's work");
  const money = section("Payments and income");
  assert.match(await tile(money, "Confirmed today").textContent(), /^UGX /);
  await tile(money, "Awaiting approval").waitFor();
  const event = section("Upcoming events").getByRole("listitem").filter({ hasText: title });
  await event.getByText("118 registrations").waitFor();
  await event.getByText("2 of 120 places left").waitFor();
  // Activity from other suites may or may not exist yet: either the list or its empty state shows.
  const activity = section("Recent activity");
  await activity.getByRole("list", { name: "Recent activity" }).or(activity.getByText("No staff activity has been recorded yet.")).waitFor();
  await assertFitsViewport(page);
  await page.screenshot({ path: "test-results/overview-management-desktop.png", fullPage: true });
  await money.getByRole("button", { name: "Open Payments" }).click();
  await page.getByRole("heading", { name: "Payments", level: 1 }).waitFor();
  await page.getByRole("button", { name: "Sign out" }).click();

  // Finance, phone: money and events, no member figures or staff activity.
  await page.setViewportSize({ width: 390, height: 844 });
  await signInAs(page, base, finance, password);
  await page.getByRole("heading", { name: "Overview", level: 1 }).waitFor();
  await tile(section("Payments and income"), "Confirmed today").waitFor();
  await section("Upcoming events").getByText(title).waitFor();
  assert.equal(await section("Membership").count(), 0);
  assert.equal(await section("Recent activity").count(), 0);
  await assertFitsViewport(page);
  await page.screenshot({ path: "test-results/overview-finance-mobile.png", fullPage: true });
  await page.getByRole("button", { name: "Sign out" }).click();

  // Membership, phone: member figures only, and a way into the register.
  await signInAs(page, base, officer, password);
  await page.getByRole("heading", { name: "Overview", level: 1 }).waitFor();
  await tile(section("Membership"), "Profile changes to review").waitFor();
  assert.equal(await section("Payments and income").count(), 0);
  assert.equal(await section("Upcoming events").count(), 0);
  await assertFitsViewport(page);
  await section("Membership").getByRole("button", { name: "Open Members" }).click();
  await page.getByRole("heading", { name: "Members", exact: true }).waitFor();
  await page.getByRole("button", { name: "Sign out" }).click();

  // Check-in staff have no overview and go straight to scanning.
  await signInAs(page, base, desk, password);
  // With a single event open for check-in the desk opens it directly.
  await page.getByRole("heading", { name: "Check-in", level: 1 }).or(page.getByRole("heading", { name: title, level: 1 })).first().waitFor();
  assert.equal(await page.getByRole("heading", { name: "Overview", exact: true }).count(), 0);

  assert.deepEqual(errors, []);
});
