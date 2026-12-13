import { WorkflowError } from "../../lib/staff/error.ts";
import type { EventFormat, PublishedEvent, TicketType } from "../staff-events/model.ts";

export type Attendance = "inPerson" | "online";
export const attendanceLabels: Record<Attendance, string> = { inPerson: "In person", online: "Online" };

/** What a visitor submits. Validated on the server; never trusted as typed. */
export interface RegistrationInput {
  ticketId: string;
  fullName: string;
  certificateName: string;
  email: string;
  phone: string;
  organisation: string;
  jobTitle: string;
  /** IIA Global member ID, required for member tickets. */
  memberNumber: string;
  attendance: Attendance;
  /** Address the invoice to the organisation instead of the person. */
  invoiceOrganisation: boolean;
  consent: boolean;
  /** Honeypot: hidden from people, so any value means an automated submission. */
  website?: string;
}

export interface Attendee {
  fullName: string;
  certificateName: string;
  email: string;
  phone: string;
  organisation: string;
  jobTitle: string;
  memberNumber: string | null;
  attendance: Attendance;
}

export type PaymentStatus = "unpaid" | "paid" | "notRequired";
export const paymentLabels: Record<PaymentStatus, string> = { unpaid: "Awaiting payment", paid: "Paid", notRequired: "No payment needed" };

export const registrationLimits = { name: 150, email: 254, phone: 30, organisation: 200, jobTitle: 120, memberNumber: 150 } as const;

function text(value: unknown, label: string, max: number, required: boolean): string {
  const trimmed = typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
  if (required && !trimmed) throw new WorkflowError(`Enter ${label}.`);
  if (trimmed.length > max) throw new WorkflowError(`Keep ${label} to ${max} characters.`);
  return trimmed;
}

/** Normalises an email for comparison and duplicate checks. */
export function normaliseEmail(value: unknown): string {
  const email = text(value, "your email address", registrationLimits.email, true).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new WorkflowError("Enter a valid email address.");
  return email;
}

/** Why registration is not possible right now, or null when it is open. */
export function registrationClosedReason(event: Pick<PublishedEvent, "registrationClosesAt" | "tickets" | "capacity">,
  registered: number, now: Date): string | null {
  if (now >= event.registrationClosesAt) return "Registration for this event has closed.";
  if (!event.tickets.length) return "Registration will open when ticket prices are announced.";
  if (event.capacity !== null && registered >= event.capacity) return "This event is fully booked.";
  return null;
}

export interface CheckedRegistration {
  ticket: TicketType;
  attendee: Attendee;
  invoiceOrganisation: boolean;
}

/**
 * Validates a submission against the published event. Membership is confirmed
 * separately against the register, because only the server can see it.
 */
export function checkRegistration(input: Partial<RegistrationInput> | undefined, event: Pick<PublishedEvent, "tickets"> & { format: EventFormat }): CheckedRegistration {
  if (!input || typeof input !== "object") throw new WorkflowError("Complete the registration form.");
  if (input.website) throw new WorkflowError("Your registration could not be accepted.");
  const ticket = event.tickets.find(t => t.id === input.ticketId);
  if (!ticket) throw new WorkflowError("Choose a ticket.");
  if (input.consent !== true) throw new WorkflowError("Confirm that IIA Uganda may use your details to manage this registration.");

  const fullName = text(input.fullName, "your full name", registrationLimits.name, true);
  const phone = text(input.phone, "your phone number", registrationLimits.phone, true);
  if (!/^\+?[0-9 ()-]{7,30}$/.test(phone)) throw new WorkflowError("Enter a valid phone number.");
  const organisation = text(input.organisation, "your organisation", registrationLimits.organisation, false);
  if (input.invoiceOrganisation === true && !organisation) throw new WorkflowError("Enter the organisation to invoice.");

  const memberNumber = text(input.memberNumber, "your IIA membership number", registrationLimits.memberNumber, ticket.audience === "member");
  const attendance: Attendance = event.format === "online" ? "online"
    : event.format === "inPerson" ? "inPerson"
    : input.attendance === "online" ? "online" : input.attendance === "inPerson" ? "inPerson"
    : (() => { throw new WorkflowError("Choose whether you will attend in person or online."); })();

  return {
    ticket,
    invoiceOrganisation: input.invoiceOrganisation === true,
    attendee: {
      fullName,
      certificateName: text(input.certificateName, "the name for your certificate", registrationLimits.name, false) || fullName,
      email: normaliseEmail(input.email),
      phone,
      organisation,
      jobTitle: text(input.jobTitle, "your job title", registrationLimits.jobTitle, false),
      memberNumber: memberNumber || null,
      attendance,
    },
  };
}

/** Member status values the register treats as being in good standing. */
export function isMemberInGoodStanding(status: unknown): boolean {
  return status === "active";
}

/** Invoice numbers run per Kampala calendar year, for example INV-2027-000042. */
export function formatInvoiceNumber(year: number, sequence: number): string {
  if (!Number.isInteger(sequence) || sequence < 1 || sequence > 999_999) throw new Error("Invoice sequence out of range.");
  return `INV-${year}-${String(sequence).padStart(6, "0")}`;
}

export function kampalaYear(now: Date): number {
  return Number(new Intl.DateTimeFormat("en", { timeZone: "Africa/Kampala", year: "numeric" }).format(now));
}
