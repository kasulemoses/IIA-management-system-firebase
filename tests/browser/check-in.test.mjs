import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { test } from "node:test";
import { initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore, Timestamp } from "firebase-admin/firestore";
import { chromium } from "playwright-core";
import { assignRoles } from "../support/staff.mjs";
import { publishEvent } from "../support/events.mjs";
import { assertFitsViewport, signInAs, startAppAndBrowser } from "../support/browser.mjs";

const run = randomUUID().slice(0, 8);
const password = randomUUID();

test("participants get a QR ticket; desks scan, search and admit each person once", { timeout: 240000 }, async t => {
  const app = initializeApp({ projectId: "demo-iia-uganda" }, "browser-check-in-" + run);
  const db = getFirestore(app);
  const slug = "desk-event-" + run;
  const title = "Check-in forum " + run;
  await publishEvent(app, slug, { title, format: "inPerson" });
  const account = async (label, roles) => {
    const email = `${label}-${run}@example.test`;
    const { uid } = await getAuth(app).createUser({ email, password });
    await assignRoles(app, uid, email, roles);
    return email;
  };
  const desk = await account("desk", { checkInStaff: null });
  const officer = await account("officer", { eventsOfficer: null });
  const finance = await account("finance", { financeOfficer: null });

  const { base, browser } = await startAppAndBrowser(t, 3105);
  const errors = [];
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.on("pageerror", e => errors.push(e.message));
  page.setDefaultTimeout(12000);
  await mkdir("test-results", { recursive: true });

  // Two participants register: one free, one paying later.
  const register = async (ticket, name, phone) => {
    await page.goto(`${base}/events/${slug}/register`);
    await page.getByRole("radio", { name: ticket }).check();
    await page.getByLabel("Full name").fill(name);
    await page.getByLabel("Email", { exact: true }).fill(`${name.split(" ")[0].toLowerCase()}-${run}@example.test`);
    await page.getByLabel("Phone", { exact: true }).fill(phone);
    await page.getByLabel(/I confirm these details/).check();
    await page.getByRole("button", { name: /^Register/ }).click();
    return base + await page.getByRole("link", { name: "View your ticket" }).getAttribute("href");
  };
  const freeTicket = await register(/Student/, "Grace Akello", "+256 772 555 101");
  const paidTicket = await register(/Non-member/, "Peter Ssali", "+256 772 555 202");

  // The ticket page shows the QR code and fits a phone.
  await page.goto(freeTicket);
  await page.getByRole("img", { name: "Check-in QR code" }).waitFor();
  await page.getByText("Grace Akello").waitFor();
  await assertFitsViewport(page);
  await page.screenshot({ path: "test-results/check-in-ticket-mobile.png", fullPage: true });
  await page.goto(paidTicket);
  await page.getByText(/payment is still due/).waitFor();

  // Before the event, it is not offered for check-in. Other suites may leave events open, so
  // accept either the empty state or a list without this event.
  await signInAs(page, base, desk, password);
  const empty = page.getByText("No events are open for check-in.");
  await empty.or(page.getByText("Choose the event you are checking people in for.")).or(page.getByText(/checked in$/)).first().waitFor();
  assert.equal(await page.getByRole("button", { name: new RegExp(title) }).count(), 0);
  assert.equal(await page.getByRole("heading", { name: title }).count(), 0);
  await page.getByRole("button", { name: "Sign out" }).click();

  // The event starts.
  await db.doc(`publicEvents/${slug}`).update({
    startsAt: Timestamp.fromMillis(Date.now() - 3_600_000), endsAt: Timestamp.fromMillis(Date.now() + 6 * 3_600_000),
  });
  const openEvent = async p => {
    const heading = p.getByRole("heading", { name: title });
    const choice = p.getByRole("button", { name: new RegExp(title) });
    await heading.or(choice).first().waitFor();
    if (await choice.count()) await choice.click();
    await heading.waitFor();
  };

  // A volunteer desk on a phone: scan by handheld scanner (typed link + Enter).
  await signInAs(page, base, desk, password);
  await openEvent(page);
  assert.equal(await page.getByRole("navigation", { name: "Staff workspaces" }).count(), 0, "check-in staff see only check-in");
  await page.getByText("0 of 2 checked in").waitFor();
  await page.getByLabel("This desk").fill("Desk 3");
  const scanBox = page.getByLabel("Ticket code or link");
  await scanBox.fill(freeTicket);
  await scanBox.press("Enter");
  await page.getByRole("region", { name: "Checked in: Grace Akello" }).waitFor();
  await page.getByText("1 of 2 checked in").waitFor();
  await scanBox.fill(freeTicket);
  await scanBox.press("Enter");
  const already = page.getByRole("region", { name: "Already checked in: Grace Akello" });
  await already.getByText(/At Desk 3/).waitFor();
  await scanBox.fill(paidTicket);
  await scanBox.press("Enter");
  const pending = page.getByRole("region", { name: "Payment pending: Peter Ssali" });
  await pending.getByText("Send this person to an events officer or the Finance desk.").waitFor();
  assert.equal(await page.getByRole("button", { name: "Admit with payment pending" }).count(), 0);
  await assertFitsViewport(page);
  await page.screenshot({ path: "test-results/check-in-desk-mobile.png", fullPage: true });

  // Errors and empty search.
  await scanBox.fill("https://example.com/not-a-ticket");
  await scanBox.press("Enter");
  await page.getByRole("alert").filter({ hasText: "not an IIA Uganda ticket" }).waitFor();
  await page.getByLabel("Name, phone or invoice number").fill("Nobody Here");
  await page.getByRole("button", { name: "Search" }).click();
  await page.getByText("Nobody registered for this event matches.").waitFor();
  await page.getByLabel("Name, phone or invoice number").fill("0772555202");
  await page.getByRole("button", { name: "Search" }).click();
  const match = page.getByRole("list", { name: "Matching participants" }).getByRole("listitem");
  await match.getByText("Peter Ssali").waitFor();
  await match.getByText("phone ••• 202").waitFor();
  await page.getByRole("button", { name: "Sign out" }).click();

  // Finance has no check-in workspace.
  await signInAs(page, base, finance, password);
  await page.getByRole("button", { name: "Payments", exact: true }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Check-in", exact: true }).count(), 0);
  await page.getByRole("button", { name: "Sign out" }).click();

  // The QR image becomes a fake camera feed for the events officer's laptop.
  await page.goto(paidTicket);
  // Chrome's fake camera on Linux drops frames with an odd width or height, so capture an even-sized area.
  const box = await page.getByRole("img", { name: "Check-in QR code" }).boundingBox();
  const even = n => Math.ceil(n / 2) * 2;
  const frame = await page.screenshot({
    type: "jpeg", quality: 95,
    clip: { x: Math.floor(box.x), y: Math.floor(box.y), width: even(box.width + 1), height: even(box.height + 1) },
  });
  const feed = resolve("test-results/ticket-qr.mjpeg");
  await writeFile(feed, Buffer.concat(Array(10).fill(frame)));
  const cameraBrowser = await chromium.launch({
    executablePath: process.env.CHROME_BIN || undefined,
    args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-video-capture=${feed}`],
  });
  t.after(() => cameraBrowser.close());
  const laptop = await cameraBrowser.newPage({ viewport: { width: 1280, height: 900 } });
  laptop.on("pageerror", e => errors.push(e.message));
  laptop.setDefaultTimeout(15000);
  await laptop.context().grantPermissions(["camera"], { origin: base });

  await signInAs(laptop, base, officer, password);
  await laptop.getByRole("button", { name: "Check-in", exact: true }).click();
  await openEvent(laptop);
  await laptop.getByLabel("This desk").fill("Help desk");
  await laptop.getByRole("button", { name: "Scan with camera" }).click();
  const scanned = laptop.getByRole("region", { name: "Payment pending: Peter Ssali" });
  // If the camera never reads the code, keep a picture of the desk for the CI artifacts.
  await scanned.waitFor().catch(async error => {
    await laptop.screenshot({ path: "test-results/check-in-camera-failure.png", fullPage: true });
    throw error;
  });
  await laptop.getByRole("button", { name: "Stop camera" }).click();
  await scanned.getByRole("button", { name: "Admit with payment pending" }).click();
  const admitted = laptop.getByRole("region", { name: "Checked in: Peter Ssali" });
  await admitted.getByText("Admitted with payment pending.").waitFor();
  await laptop.getByText("2 of 2 checked in").waitFor();
  await assertFitsViewport(laptop);
  await laptop.screenshot({ path: "test-results/check-in-desk-desktop.png", fullPage: true });

  // An events officer can undo a volunteer's check-in; the ticket page reflects check-in.
  await laptop.getByLabel("Name, phone or invoice number").fill("grace");
  await laptop.getByRole("button", { name: "Search" }).click();
  await laptop.getByRole("list", { name: "Matching participants" }).getByText(/Checked in/).waitFor();
  assert.ok(await laptop.getByRole("button", { name: "Check in Grace Akello" }).isDisabled());
  await admitted.getByRole("button", { name: "Undo check-in" }).click();
  await laptop.getByText("Check-in for Peter Ssali was undone.").waitFor();
  await laptop.getByText("1 of 2 checked in").waitFor();
  await laptop.goto(freeTicket);
  await laptop.getByText(/^Checked in/).waitFor();
  assert.equal(await laptop.getByRole("img", { name: "Check-in QR code" }).count(), 0);

  assert.deepEqual(errors, []);
});
