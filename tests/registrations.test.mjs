import assert from "node:assert/strict";
import { test } from "node:test";
import {
  checkRegistration, formatInvoiceNumber, isMemberInGoodStanding, kampalaYear, registrationClosedReason,
} from "../src/features/registrations/model.ts";
import { issuer } from "../src/features/invoices/model.ts";

const tickets = [
  { id: "t-member", name: "Member", audience: "member", priceUgx: 1_500_000 },
  { id: "t-guest", name: "Non-member", audience: "nonMember", priceUgx: 1_600_000 },
];
const event = { tickets, format: "hybrid" };
const input = {
  ticketId: "t-guest", fullName: "  Amina   Nakato ", certificateName: "", email: " Amina@Example.TEST ",
  phone: "+256 700 123456", organisation: "Example Ltd", jobTitle: "Auditor", memberNumber: "",
  attendance: "online", invoiceOrganisation: true, consent: true, website: "",
};

test("a valid submission is normalised", () => {
  const { ticket, attendee, invoiceOrganisation } = checkRegistration(input, event);
  assert.equal(ticket.id, "t-guest");
  assert.equal(attendee.fullName, "Amina Nakato");
  assert.equal(attendee.certificateName, "Amina Nakato");
  assert.equal(attendee.email, "amina@example.test");
  assert.equal(attendee.memberNumber, null);
  assert.equal(attendee.attendance, "online");
  assert.equal(invoiceOrganisation, true);
});

test("attendance follows the event format and is required only for hybrid events", () => {
  assert.equal(checkRegistration({ ...input, attendance: "online" }, { ...event, format: "inPerson" }).attendee.attendance, "inPerson");
  assert.equal(checkRegistration({ ...input, attendance: undefined }, { ...event, format: "online" }).attendee.attendance, "online");
  assert.throws(() => checkRegistration({ ...input, attendance: "" }, event), /in person or online/);
});

test("invalid submissions are refused with a specific message", () => {
  const cases = [
    [{ website: "http://spam.example" }, /could not be accepted/],
    [{ ticketId: "t-missing" }, /Choose a ticket/],
    [{ consent: false }, /Confirm that IIA Uganda/],
    [{ fullName: " " }, /full name/],
    [{ phone: "call me" }, /valid phone/],
    [{ email: "nobody" }, /valid email/],
    [{ organisation: "" }, /organisation to invoice/],
    [{ ticketId: "t-member", memberNumber: "" }, /membership number/],
    [{ fullName: "x".repeat(151) }, /150 characters/],
  ];
  for (const [change, message] of cases) assert.throws(() => checkRegistration({ ...input, ...change }, event), message);
  assert.equal(checkRegistration({ ...input, ticketId: "t-member", memberNumber: " 0042 " }, event).attendee.memberNumber, "0042");
});

test("registration closes on the deadline, without tickets and when full", () => {
  const closes = new Date("2030-04-01T06:00:00Z");
  const open = { registrationClosesAt: closes, tickets, capacity: 2 };
  assert.equal(registrationClosedReason(open, 1, new Date("2030-03-31T00:00:00Z")), null);
  assert.match(registrationClosedReason(open, 1, closes), /closed/);
  assert.match(registrationClosedReason({ ...open, tickets: [] }, 0, new Date(0)), /prices are announced/);
  assert.match(registrationClosedReason(open, 2, new Date(0)), /fully booked/);
  assert.equal(registrationClosedReason({ ...open, capacity: null }, 5000, new Date(0)), null);
});

test("only active register entries count as members in good standing", () => {
  assert.equal(isMemberInGoodStanding("active"), true);
  for (const status of ["inactive", "Active", "", undefined]) assert.equal(isMemberInGoodStanding(status), false);
});

test("invoice numbers are sequential per Kampala year", () => {
  assert.equal(formatInvoiceNumber(2027, 42), "INV-2027-000042");
  assert.throws(() => formatInvoiceNumber(2027, 0));
  assert.equal(kampalaYear(new Date("2026-12-31T20:59:59Z")), 2026);
  assert.equal(kampalaYear(new Date("2026-12-31T21:00:00Z")), 2027);
});

test("issuer details come from configuration with a safe default", () => {
  const configured = issuer({ IIA_INVOICE_DETAILS: "Plot 1, Kampala | TIN 1000000000", IIA_PAYMENT_INSTRUCTIONS: "Pay by bank." });
  assert.deepEqual(configured.details, ["Plot 1, Kampala", "TIN 1000000000"]);
  assert.equal(configured.paymentInstructions, "Pay by bank.");
  assert.match(issuer({}).paymentInstructions, /quote the invoice number/i);
});
