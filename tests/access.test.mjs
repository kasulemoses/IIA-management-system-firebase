import assert from "node:assert/strict";
import { test } from "node:test";
import {
  activeRoles, checkGrant, checkRevoke, endOfKampalaDay, permissionsOf, requireOtherPermanentAdministrator,
} from "../src/features/access/model.ts";

const now = new Date("2027-01-10T08:00:00Z");
const days = n => new Date(now.valueOf() + n * 86_400_000);
const grant = expiresAt => ({ expiresAt, grantedAt: null, grantedBy: null });
const staffMember = roles => ({ email: null, roles: Object.fromEntries(Object.entries(roles).map(([r, e]) => [r, grant(e)])) });

test("permissions come only from roles whose access period has not ended", () => {
  const record = staffMember({ eventsOfficer: null, administrator: days(-1), membershipOfficer: days(3) });
  assert.deepEqual(activeRoles(record, now).sort(), ["eventsOfficer", "membershipOfficer"]);
  const granted = permissionsOf(record, now);
  assert.ok(granted.has("events.publish") && granted.has("members.manage"));
  assert.equal(granted.has("staff.manage"), false);
  assert.equal(permissionsOf(null, now).size, 0);
  assert.equal(permissionsOf(staffMember({ unknownRole: null }), now).size, 0);
  assert.equal(permissionsOf(staffMember({ websiteEditor: null }), now).has("events.publish"), false);
});

test("only administrators grant access, within the allowed period", () => {
  const admin = staffMember({ administrator: null });
  assert.equal(checkGrant(admin, "financeOfficer", null, now), "financeOfficer");
  assert.equal(checkGrant(admin, "administrator", days(30), now), "administrator");
  assert.throws(() => checkGrant(staffMember({ eventsOfficer: null }), "eventsOfficer", null, now), /Administrator access/);
  assert.throws(() => checkGrant(staffMember({ administrator: days(-1) }), "eventsOfficer", null, now), /Administrator access/);
  assert.throws(() => checkGrant(admin, "superuser", null, now), /recognised/);
  assert.throws(() => checkGrant(admin, "eventsOfficer", days(-1), now), /future/);
  assert.throws(() => checkGrant(admin, "eventsOfficer", days(400), now), /366 days/);
});

test("delegated administrators cannot extend or escalate their own access", () => {
  const delegate = staffMember({ administrator: days(14) });
  assert.equal(checkGrant(delegate, "eventsOfficer", days(7), now), "eventsOfficer");
  assert.throws(() => checkGrant(delegate, "eventsOfficer", null, now), /until their own access ends/);
  assert.throws(() => checkGrant(delegate, "eventsOfficer", days(20), now), /until their own access ends/);
  assert.throws(() => checkGrant(delegate, "administrator", days(7), now), /permanent administrator/);
});

test("revocation keeps a permanent administrator and blocks self-removal", () => {
  const staff = new Map([
    ["a", staffMember({ administrator: null })],
    ["b", staffMember({ administrator: null, eventsOfficer: null })],
    ["d", staffMember({ administrator: days(5) })],
  ]);
  assert.throws(() => checkRevoke("a", staff.get("a"), "a", "administrator", staff, now), /your own/);
  assert.equal(checkRevoke("a", staff.get("a"), "b", "administrator", staff, now), "administrator");
  assert.equal(checkRevoke("d", staff.get("d"), "b", "eventsOfficer", staff, now), "eventsOfficer");
  assert.throws(() => checkRevoke("d", staff.get("d"), "b", "administrator", staff, now), /permanent administrator/);
  assert.throws(() => checkRevoke("a", staff.get("a"), "b", "financeOfficer", staff, now), /already been removed/);
  staff.delete("b");
  assert.throws(() => requireOtherPermanentAdministrator(staff, "a"), /at least one permanent/);
  assert.doesNotThrow(() => requireOtherPermanentAdministrator(staff, "d"));
});

test("access end dates are the last second of the Kampala day", () => {
  assert.equal(endOfKampalaDay("2027-02-01").toISOString(), "2027-02-01T20:59:59.000Z");
  assert.throws(() => endOfKampalaDay("2027-02-30"), /valid/);
  assert.throws(() => endOfKampalaDay("tomorrow"), /end date/);
});
