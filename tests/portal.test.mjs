import assert from "node:assert/strict";
import { test } from "node:test";
import { memberStatuses } from "../src/features/members/model.ts";
import { linkResendSeconds, mayResend, portalSignInUrl, standing } from "../src/features/portal/model.ts";

test("sign-in links bring members back to the portal with only the one-time code", () => {
  const generated = "https://demo.firebaseapp.com/__/auth/action?apiKey=x&mode=signIn&oobCode=CODE-123&continueUrl=https%3A%2F%2Fevil.example&lang=en";
  const url = new URL(portalSignInUrl(generated, "https://members.iia.example", "key-1"));
  assert.equal(url.origin + url.pathname, "https://members.iia.example/portal");
  assert.deepEqual(Object.fromEntries(url.searchParams), { mode: "signIn", oobCode: "CODE-123", apiKey: "key-1" });
  assert.throws(() => portalSignInUrl("https://demo.firebaseapp.com/__/auth/action?mode=signIn", "https://x.example", "k"), /sign-in code/);
});

test("a new link can be sent once the resend interval has passed", () => {
  const now = new Date("2026-12-03T10:00:00Z");
  assert.equal(mayResend(null, now), true);
  assert.equal(mayResend(new Date(now.getTime() - (linkResendSeconds * 1000 - 1)), now), false);
  assert.equal(mayResend(new Date(now.getTime() - linkResendSeconds * 1000), now), true);
});

test("every membership status has wording for the member", () => {
  assert.deepEqual(Object.keys(standing).sort(), Object.keys(memberStatuses).sort());
  assert.equal(standing.active.tone, "good");
  assert.equal(standing.expired.tone, "warning");
  for (const s of ["suspended", "cancelled"]) assert.equal(standing[s].tone, "stop");
  for (const s of Object.values(standing)) assert.ok(s.detail.length > 20);
});

test("profile details are checked and split into immediate and reviewed changes", async () => {
  const { checkProfile, planProfileChange } = await import("../src/features/portal/profile-model.ts");
  const current = { name: "Agnes Akello", email: "agnes@example.test", phone: "+256 772 000111", organisation: "Audit Office" };
  assert.deepEqual(checkProfile({ name: "  Agnes   Akello ", email: " AGNES@Example.test", phone: "", organisation: " " }),
    { name: "Agnes Akello", email: "agnes@example.test", phone: "", organisation: "" });
  assert.throws(() => checkProfile({ name: "A", email: "nope", phone: "call me", organisation: "" }),
    /enter your full name, enter a valid email address, enter a phone number/);
  assert.throws(() => checkProfile(undefined), /full name/);

  assert.deepEqual(planProfileChange(current, { ...current }), { contact: {}, reviewed: {} });
  assert.deepEqual(planProfileChange(current, { ...current, phone: "+256 700 123456", organisation: "" }),
    { contact: { phone: "+256 700 123456", organisation: "" }, reviewed: {} });
  assert.deepEqual(planProfileChange(current, { ...current, name: "Agnes Akello Nambi", email: "new@example.test" }),
    { contact: {}, reviewed: { name: "Agnes Akello Nambi", email: "new@example.test" } });
});
