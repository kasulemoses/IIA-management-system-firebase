import assert from "node:assert/strict";
import { test } from "node:test";
import { permissionsOf } from "../src/features/access/model.ts";
import {
  checkInOutcome, isCheckInOpen, maskPhone, matchesQuery, parseAttendeeQuery, requireUndoAllowed, searchKeys,
  ticketTokenFrom, validateDesk,
} from "../src/features/check-in/model.ts";

const token = "AbCdEfGhIjKlMnOpQrStUvWxYz012-_9";

test("the ticket token is read from a scanned link or typed on its own", () => {
  assert.equal(ticketTokenFrom(`https://iia.example/tickets/${token}`), token);
  assert.equal(ticketTokenFrom(` https://iia.example/tickets/${token}?utm=x `), token);
  assert.equal(ticketTokenFrom(token), token);
  assert.equal(ticketTokenFrom(`https://iia.example/invoices/${token}x`), null);
  assert.equal(ticketTokenFrom(`https://iia.example/tickets/${token}extra`), null);
  assert.equal(ticketTokenFrom("hello"), null);
  assert.equal(ticketTokenFrom(undefined), null);
});

test("check-in opens a day before the event and closes a day after it ends", () => {
  const event = { startsAt: new Date("2027-05-10T06:00:00Z"), endsAt: new Date("2027-05-11T14:00:00Z") };
  assert.equal(isCheckInOpen(event, new Date("2027-05-09T05:59:00Z")), false);
  assert.equal(isCheckInOpen(event, new Date("2027-05-09T06:00:00Z")), true);
  assert.equal(isCheckInOpen(event, new Date("2027-05-12T14:00:00Z")), true);
  assert.equal(isCheckInOpen(event, new Date("2027-05-12T14:01:00Z")), false);
});

test("search keys cover name prefixes, phone and invoice; queries match on every word", () => {
  const keys = searchKeys({ fullName: "Ámos Nampijja-Kato", phone: "+256 772 123 456" }, "INV-2027-000042");
  for (const key of ["am", "amos", "na", "nampijja", "ka", "kato", "p:772123456", "inv-2027-000042"]) assert.ok(keys.includes(key), key);
  assert.equal(keys.includes("a"), false);

  assert.deepEqual(parseAttendeeQuery("0772 123456"), { key: "p:772123456", words: [] });
  assert.deepEqual(parseAttendeeQuery("inv-2027-000042"), { key: "inv-2027-000042", words: [] });
  const query = parseAttendeeQuery(" amos  NAMP ");
  assert.deepEqual(query, { key: "amos", words: ["amos", "namp"] });
  assert.equal(matchesQuery("Ámos Nampijja-Kato", query), true);
  assert.equal(matchesQuery("Amos Kato", query), false);
  assert.throws(() => parseAttendeeQuery("a"), /two letters/);
  assert.throws(() => parseAttendeeQuery("0772"), /seven digits/);
});

test("only the last digits of a phone number reach the desk", () => {
  assert.equal(maskPhone("+256 772 123 456"), "••• 456");
  assert.equal(maskPhone(""), "");
});

test("a desk needs a short name", () => {
  assert.equal(validateDesk("  Desk   2 "), "Desk 2");
  assert.throws(() => validateDesk(" "), /Name this desk/);
  assert.throws(() => validateDesk("x".repeat(41)), /Name this desk/);
});

test("each ticket is admitted once; unpaid places need an events officer", () => {
  const officer = { admitUnpaid: false, canManage: true };
  assert.equal(checkInOutcome({ checkedIn: false, paymentStatus: "paid" }, officer), "checkedIn");
  assert.equal(checkInOutcome({ checkedIn: false, paymentStatus: "notRequired" }, officer), "checkedIn");
  assert.equal(checkInOutcome({ checkedIn: true, paymentStatus: "paid" }, officer), "alreadyCheckedIn");
  assert.equal(checkInOutcome({ checkedIn: false, paymentStatus: "unpaid" }, officer), "paymentPending");
  assert.equal(checkInOutcome({ checkedIn: false, paymentStatus: "unpaid" }, { admitUnpaid: true, canManage: true }), "checkedIn");
  assert.throws(() => checkInOutcome({ checkedIn: false, paymentStatus: "unpaid" }, { admitUnpaid: true, canManage: false }), /events officer/);
  assert.equal(checkInOutcome({ checkedIn: true, paymentStatus: "unpaid" }, { admitUnpaid: true, canManage: true }), "alreadyCheckedIn");
});

test("a check-in can be undone by whoever made it, or by an events officer", () => {
  const checkIn = { by: { uid: "desk-a" } };
  assert.doesNotThrow(() => requireUndoAllowed(checkIn, "desk-a", false));
  assert.doesNotThrow(() => requireUndoAllowed(checkIn, "officer", true));
  assert.throws(() => requireUndoAllowed(checkIn, "desk-b", false), /Only the person/);
  assert.throws(() => requireUndoAllowed(null, "desk-a", true), /not checked in/);
});

test("check-in staff can only scan; events officers can also manage check-in", () => {
  const now = new Date();
  const record = roles => ({ email: null, roles: Object.fromEntries(roles.map(r => [r, { expiresAt: null, grantedAt: null, grantedBy: null }])) });
  assert.deepEqual([...permissionsOf(record(["checkInStaff"]), now)], ["checkin.scan"]);
  const officer = permissionsOf(record(["eventsOfficer"]), now);
  assert.ok(officer.has("checkin.scan") && officer.has("checkin.manage"));
  assert.equal(permissionsOf(record(["financeOfficer"]), now).has("checkin.scan"), false);
});
