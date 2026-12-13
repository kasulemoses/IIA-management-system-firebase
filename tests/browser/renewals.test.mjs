import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { test } from "node:test";
import { initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { addMemberWithEmail } from "../support/events.mjs";
import { assignRoles, portalLinkFor } from "../support/staff.mjs";
import { assertFitsViewport, signInAs, startAppAndBrowser } from "../support/browser.mjs";
import { graceEnds, membershipYear } from "../../src/features/subscriptions/model.ts";

const run = randomUUID().slice(0, 8);
const password = randomUUID();
const cronSecret = "test-cron-" + randomUUID();

test("staff see renewal progress and run it; a member in grace is told when it ends; the schedule needs its secret", { timeout: 240000 }, async t => {
  const app = initializeApp({ projectId: "demo-iia-uganda" }, "browser-renewals-" + run);
  const staff = async (label, roles) => {
    const email = `${label}-${run}@example.test`;
    const { uid } = await getAuth(app).createUser({ email, password });
    await assignRoles(app, uid, email, roles);
    return email;
  };
  const officer = await staff("officer", { membershipOfficer: null });
  const manager = await staff("manager", { management: null });
  // A member whose paid period ended three weeks ago: active, within grace.
  const kampala = days => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Kampala" }).format(new Date(Date.now() + days * 864e5));
  const paidThrough = kampala(-21);
  const email = `grace-${run}@example.test`;
  await addMemberWithEmail(app, { globalId: "GR-" + run, email, name: "Grace Nakato", status: "active", paidThrough });
  const { base, browser } = await startAppAndBrowser(t, 3116, { CRON_SECRET: cronSecret });
  await mkdir("test-results", { recursive: true });
  const errors = [];
  const watch = page => { page.on("pageerror", e => errors.push(e.message)); page.setDefaultTimeout(15000); return page; };

  // The scheduled endpoint refuses callers without the secret.
  const cron = auth => fetch(base + "/api/cron/renewals", { headers: auth ? { authorization: auth } : {} });
  assert.equal((await cron()).status, 401);
  assert.equal((await cron("Bearer wrong-secret-of-some-length")).status, 401);
  const scheduled = await cron(`Bearer ${cronSecret}`);
  assert.equal(scheduled.status, 200);
  assert.equal((await scheduled.json()).date, kampala(0));

  // Membership officer, desktop: progress for the year, and Run now.
  const desk = watch(await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage());
  await signInAs(desk, base, officer, password);
  await desk.getByRole("button", { name: "Members", exact: true }).click();
  const panel = desk.getByRole("region", { name: /^Renewals \d{4}\/\d{2}$/ });
  await panel.getByText("Still to renew").waitFor();
  await panel.getByText(/Last run .* by Daily schedule/).waitFor();
  await assertFitsViewport(desk);
  const month = Number(kampala(0).slice(5, 7));
  await panel.getByText(month >= 4 && month <= 8 ? /keep their benefits until/ : /This renewal season has closed.*The next season opens on 1 April/).waitFor();
  await panel.screenshot({ path: "test-results/renewals-staff-desktop.png" });
  await panel.getByRole("button", { name: "Run now" }).click();
  await desk.getByRole("status").filter({ hasText: /^Renewal run complete/ }).waitFor();
  await desk.getByRole("region", { name: /^Renewals/ }).getByText(new RegExp(`Last run .* by ${officer.replace(/[.]/g, "\\.")}`)).waitFor();

  // Management, phone: sees the figures but cannot run it.
  const phone = watch(await (await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })).newPage());
  await signInAs(phone, base, manager, password);
  await phone.getByRole("button", { name: "Members", exact: true }).click();
  const managerPanel = phone.getByRole("region", { name: /^Renewals/ });
  await managerPanel.getByText("Still to renew").waitFor();
  assert.equal(await managerPanel.getByRole("button", { name: "Run now" }).count(), 0);
  await assertFitsViewport(phone);
  await managerPanel.scrollIntoViewIfNeeded();
  await phone.screenshot({ path: "test-results/renewals-staff-mobile.png" });

  // The member in grace, phone: still active but told the renewal is overdue and when grace ends.
  const member = watch(await (await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })).newPage());
  await member.goto(base + "/portal");
  await member.getByLabel("Email address").fill(email);
  await member.getByRole("button", { name: "Email me a sign-in link" }).click();
  await member.getByRole("heading", { name: "Check your email" }).waitFor();
  let link = null;
  for (let i = 0; i < 40 && !link; i++) {
    link = (await portalLinkFor(app, email)).link;
    if (!link) await new Promise(r => setTimeout(r, 250));
  }
  const url = new URL(link);
  await member.goto(base + url.pathname + url.search);
  const status = member.getByRole("region", { name: "Membership status" });
  await status.getByText("Renewal overdue").waitFor();
  const end = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(graceEnds(paidThrough) + "T00:00:00Z"));
  await status.getByText(`Grace period ends ${end}; after that your membership expires.`).waitFor();
  await member.getByRole("region", { name: `Subscription ${membershipYear(kampala(0)).label}` }).waitFor();
  await assertFitsViewport(member);
  await member.screenshot({ path: "test-results/renewals-grace-mobile.png", fullPage: true });

  assert.deepEqual(errors, []);
});
