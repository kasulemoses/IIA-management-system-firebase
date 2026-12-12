import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { getFirestore } from "firebase-admin/firestore";

if (process.env.FIRESTORE_EMULATOR_HOST !== "127.0.0.1:8080" || process.env.FIREBASE_AUTH_EMULATOR_HOST !== "127.0.0.1:9099") {
  throw new Error("Run this suite using the documented Firebase emulators:exec command.");
}
// The run touches every member, so it gets an emulator project of its own and
// cannot disturb suites running alongside it.
process.env.FIREBASE_PROJECT_ID = "demo-iia-renewals";
process.env.SITE_URL = "https://members.example.test";
const { adminApp } = await import("../../src/lib/firebase/admin.ts");
const { runRenewals } = await import("../../src/features/subscriptions/renewal-run.ts");

const db = getFirestore(adminApp());
// A fixed instant in Kampala, at 08:00 (05:00 UTC) like the scheduled run.
const on = date => new Date(`${date}T05:00:00Z`);
const hash = value => createHash("sha256").update(value).digest("hex");

async function seed() {
  const existing = await db.collection("members").get();
  await Promise.all(existing.docs.map(d => d.ref.delete()));
  const reminders = await db.collection("renewalReminders").get();
  await Promise.all(reminders.docs.map(d => d.ref.delete()));
  const mail = await db.collection("mail").get();
  await Promise.all(mail.docs.map(d => d.ref.delete()));
  const add = (id, fields) => db.doc(`members/${hash(id)}`).set({
    source: "global", sourceId: id, globalId: id, name: `Member ${id}`, email: `${id.toLowerCase()}@example.test`,
    category: "Professional", phone: "", organisation: "", ...fields,
  });
  await Promise.all([
    add("OWING", { status: "active", paidThrough: "2031-05-31" }),
    add("PAID", { status: "active", paidThrough: "2032-05-31" }),
    add("OLD", { status: "active", paidThrough: "2029-05-31" }),
    add("NODATE", { status: "active", paidThrough: null }),
    add("SUSPENDED", { status: "suspended", paidThrough: "2031-05-31" }),
    add("NOEMAIL", { status: "active", paidThrough: "2031-05-31", email: null }),
  ]);
}
const member = id => db.doc(`members/${hash(id)}`).get();
const mailFor = async (id, category) => (await db.collection("mail").where("to", "==", `${id.toLowerCase()}@example.test`).get())
  .docs.filter(d => !category || d.get("category") === category);

test("the daily run reminds owing members through the season and expires them after grace", async () => {
  await seed();

  // Outside the season: only long-lapsed memberships are expired.
  let run = await runRenewals(on("2031-03-10"));
  assert.deepEqual([run.season, run.reminded, run.expired], [null, 0, 1]);
  assert.equal((await member("OLD")).get("status"), "expired");
  assert.match((await mailFor("OLD", "renewal.expired"))[0].get("message.text"), /grace period ended on 2029-08-31/);

  // 1 April: renewal opens for members paid only to 31 May. Running twice sends nothing more.
  run = await runRenewals(on("2031-04-01"));
  assert.deepEqual([run.season, run.reminded, run.expired], ["2031/32", 1, 0]);
  assert.equal((await runRenewals(on("2031-04-01"))).reminded, 0);
  assert.equal((await mailFor("OWING", "renewal.reminder.open")).length, 1);
  assert.equal((await mailFor("PAID")).length, 0, "already paid for next year");
  assert.equal((await mailFor("SUSPENDED")).length, 0, "suspended members are not reminded");

  // The run was missed until July: one grace reminder, not three emails.
  run = await runRenewals(on("2031-07-10"));
  assert.equal(run.reminded, 1);
  assert.deepEqual((await mailFor("OWING")).map(d => d.get("category")).sort(), ["renewal.reminder.grace", "renewal.reminder.open"]);
  assert.equal((await member("OWING")).get("status"), "active", "still within grace");

  run = await runRenewals(on("2031-08-01"));
  assert.equal(run.reminded, 1);
  assert.match((await mailFor("OWING", "renewal.reminder.final"))[0].get("message.subject"), /by 31 August 2031/);

  // Grace ends on 31 August; the next day the membership expires, once.
  assert.equal((await runRenewals(on("2031-08-31"))).expired, 0);
  run = await runRenewals(on("2031-09-01"));
  assert.equal(run.expired, 2, "the owing member and the one without an email address");
  assert.deepEqual([(await member("OWING")).get("status"), (await member("NOEMAIL")).get("status")], ["expired", "expired"]);
  assert.equal((await runRenewals(on("2031-09-01"))).expired, 0);
  assert.equal((await mailFor("OWING", "renewal.expired")).length, 1);

  // Untouched: paid up, no date to measure, suspended.
  assert.deepEqual(await Promise.all(["PAID", "NODATE", "SUSPENDED"].map(async id => (await member(id)).get("status"))),
    ["active", "active", "suspended"]);
  const latest = await db.doc("renewalRuns/latest").get();
  assert.deepEqual([latest.get("date"), latest.get("expired"), latest.get("by.uid")], ["2031-09-01", 0, "system:renewals"]);
  const activity = await db.collection("activityLog").where("action", "==", "renewals.run").get();
  assert.ok(activity.docs.some(d => /2 memberships expired/.test(d.get("summary"))));
});

test("a member who renews during grace is not expired or reminded again", async () => {
  await seed();
  await runRenewals(on("2031-06-02"));
  assert.equal((await mailFor("OWING", "renewal.reminder.grace")).length, 1);
  // Payment approval moves paidThrough on, as payments/service.ts does.
  await db.doc(`members/${hash("OWING")}`).update({ paidThrough: "2032-05-31" });
  assert.equal((await runRenewals(on("2031-08-01"))).reminded, 0);
  assert.equal((await mailFor("OWING", "renewal.reminder.final")).length, 0);
  await runRenewals(on("2031-09-01"));
  assert.equal((await member("OWING")).get("status"), "active");
});
