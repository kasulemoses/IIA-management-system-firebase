import { WorkflowError } from "../../lib/staff/error.ts";
import { emailFormat, memberLimits, phoneFormat } from "../members/model.ts";

/**
 * What a member may change from the portal. Contact details take effect at
 * once. The name (printed on certificates and letters) and the email (the
 * member's sign-in) go to the Membership officer first. Status, category,
 * Global ID and paid-through date are IIA's records and are not editable here.
 */
export interface ProfileFields { name: string; email: string; phone: string; organisation: string }
export const contactFields = ["phone", "organisation"] as const;
export const reviewedFields = ["name", "email"] as const;
export type ReviewedField = (typeof reviewedFields)[number];

export const profileLabels: Record<keyof ProfileFields, string> = {
  name: "Full name", email: "Email", phone: "Phone", organisation: "Organisation",
};

/** How long a link confirming a new email address works. */
export const emailConfirmHours = 24;

export type RequestState = "awaitingEmail" | "pendingReview" | "approved" | "rejected" | "cancelled";
export const requestStateLabels: Record<RequestState, string> = {
  awaitingEmail: "Waiting for the member to confirm the new email",
  pendingReview: "Waiting for review",
  approved: "Approved",
  rejected: "Not approved",
  cancelled: "Withdrawn by the member",
};
export const openStates: readonly RequestState[] = ["awaitingEmail", "pendingReview"];

const clean = (value: unknown) => typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";

/** Checks the details a member submits. Throws one message listing every problem. */
export function checkProfile(input: Partial<ProfileFields> | undefined): ProfileFields {
  const fields = {
    name: clean(input?.name), email: clean(input?.email).toLowerCase(), phone: clean(input?.phone), organisation: clean(input?.organisation),
  };
  const problems: string[] = [];
  if (fields.name.length < 2) problems.push("enter your full name");
  if (fields.name.length > memberLimits.name) problems.push(`shorten your name to ${memberLimits.name} characters`);
  if (!emailFormat.test(fields.email) || fields.email.length > memberLimits.email) problems.push("enter a valid email address");
  if (fields.phone && !phoneFormat.test(fields.phone)) problems.push("enter a phone number using digits, spaces and an optional +");
  if (fields.organisation.length > memberLimits.organisation) {
    problems.push(`shorten the organisation to ${memberLimits.organisation} characters`);
  }
  if (problems.length) throw new WorkflowError(`Please ${problems.join(", ")}.`);
  return fields;
}

/** Splits submitted details into contact changes applied now and changes that need review. */
export function planProfileChange(current: ProfileFields, submitted: ProfileFields) {
  const contact: Partial<Pick<ProfileFields, "phone" | "organisation">> = {};
  for (const key of contactFields) if (submitted[key] !== current[key]) contact[key] = submitted[key];
  const reviewed: Partial<Pick<ProfileFields, ReviewedField>> = {};
  for (const key of reviewedFields) if (submitted[key] !== current[key]) reviewed[key] = submitted[key];
  return { contact, reviewed };
}
