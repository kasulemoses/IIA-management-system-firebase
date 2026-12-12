import { WorkflowError } from "../../lib/staff/error.ts";
import { emailFormat, phoneFormat } from "../members/model.ts";

/**
 * The membership application (questionnaire §3 and §4). IIA Uganda confirmed
 * the photo, highest academic certificate and one supervisor reference; the
 * other required fields are our working default until IIA confirms them.
 */
export const applicationCategories = { professional: "Professional" } as const;
export type ApplicationCategory = keyof typeof applicationCategories;

export const genders = { female: "Female", male: "Male", notSaid: "Prefer not to say" } as const;

/** Minimum audit, risk or control experience for membership (§3, confirmed). */
export const minimumExperienceYears = 1;

export interface ApplicationFields {
  category: string;
  previousMemberNumber: string;
  forgotMemberNumber: boolean;
  globalId: string;
  title: string;
  fullName: string;
  dateOfBirth: string;
  gender: string;
  nationality: string;
  idNumber: string;
  phone: string;
  alternativePhone: string;
  address: string;
  employer: string;
  jobTitle: string;
  sector: string;
  experienceYears: string;
  institution: string;
  qualification: string;
  graduationYear: string;
  professionalQualifications: string;
  otherBodies: string;
  refereeName: string;
  refereePosition: string;
  refereeOrganisation: string;
  refereeEmail: string;
  refereePhone: string;
  declareEthics: boolean;
  declareAccurate: boolean;
  declareDataUse: boolean;
  declareServiceMessages: boolean;
  newsletter: boolean;
  hasDisciplinaryRecord: string;
  disciplinaryDetails: string;
}

type TextField = { [K in keyof ApplicationFields]: ApplicationFields[K] extends string ? K : never }[keyof ApplicationFields];
type FlagField = { [K in keyof ApplicationFields]: ApplicationFields[K] extends boolean ? K : never }[keyof ApplicationFields];

/** Labels used in messages and on the staff view, and the longest text each field takes. */
export const textFields: Record<TextField, { label: string; max: number }> = {
  category: { label: "the membership category", max: 30 },
  previousMemberNumber: { label: "your previous IIA Uganda membership number", max: 60 },
  globalId: { label: "your IIA Global or CIA candidate ID", max: 60 },
  title: { label: "your title", max: 20 },
  fullName: { label: "your full legal name", max: 150 },
  dateOfBirth: { label: "your date of birth", max: 10 },
  gender: { label: "your gender", max: 20 },
  nationality: { label: "your nationality", max: 60 },
  idNumber: { label: "your national ID or passport number", max: 40 },
  phone: { label: "your mobile phone number", max: 30 },
  alternativePhone: { label: "an alternative phone number", max: 30 },
  address: { label: "your physical address, district or city", max: 300 },
  employer: { label: "your employer or organisation", max: 200 },
  jobTitle: { label: "your job title", max: 120 },
  sector: { label: "your sector or industry", max: 120 },
  experienceYears: { label: "your years of audit, risk or control experience", max: 3 },
  institution: { label: "the institution of your highest qualification", max: 200 },
  qualification: { label: "your highest academic qualification", max: 200 },
  graduationYear: { label: "the year you completed it", max: 4 },
  professionalQualifications: { label: "your professional qualifications", max: 500 },
  otherBodies: { label: "your other professional body memberships", max: 500 },
  refereeName: { label: "your supervisor's name", max: 150 },
  refereePosition: { label: "your supervisor's position", max: 120 },
  refereeOrganisation: { label: "your supervisor's organisation", max: 200 },
  refereeEmail: { label: "your supervisor's email address", max: 254 },
  refereePhone: { label: "your supervisor's phone number", max: 30 },
  hasDisciplinaryRecord: { label: "whether you have a disciplinary record", max: 3 },
  disciplinaryDetails: { label: "details of the disciplinary action or conviction", max: 1000 },
};
const flagFields: FlagField[] = ["forgotMemberNumber", "declareEthics", "declareAccurate", "declareDataUse", "declareServiceMessages", "newsletter"];

/** Needed before an application can be submitted. Everything else is optional. */
const requiredText: TextField[] = [
  "category", "title", "fullName", "dateOfBirth", "nationality", "idNumber", "phone", "address", "employer", "jobTitle",
  "experienceYears", "institution", "qualification", "graduationYear",
  "refereeName", "refereePosition", "refereeOrganisation", "refereeEmail", "refereePhone", "hasDisciplinaryRecord",
];

export const declarations = {
  declareEthics: "I agree to follow the IIA Code of Ethics.",
  declareAccurate: "I confirm that the information I have given is true and complete.",
  declareDataUse: "I consent to IIA Uganda using my information to administer my membership.",
  declareServiceMessages: "I agree to receive service emails and SMS about my application and membership.",
} as const satisfies Partial<Record<FlagField, string>>;

export function emptyFields(): ApplicationFields {
  return {
    ...Object.fromEntries(Object.keys(textFields).map(k => [k, ""])),
    ...Object.fromEntries(flagFields.map(k => [k, false])),
    category: "professional",
  } as ApplicationFields;
}

/**
 * Cleans what the form sent so a draft can be saved: text is trimmed and
 * length-checked, ticks are true or false, and unknown keys are dropped.
 * Nothing is required yet, so a half-finished form still saves.
 */
export function readDraft(input: unknown): ApplicationFields {
  const source = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const fields = emptyFields();
  for (const [key, { label, max }] of Object.entries(textFields) as [TextField, { label: string; max: number }][]) {
    const raw = source[key];
    if (raw === undefined && fields[key]) continue; // keep the default, for example the only category on offer
    const value = typeof raw === "string" ? raw.trim().replace(/[ \t]+/g, " ") : "";
    if (value.length > max) throw new WorkflowError(`Keep ${label} to ${max} characters.`);
    fields[key] = value;
  }
  for (const key of flagFields) fields[key] = source[key] === true;
  if (fields.category && !Object.hasOwn(applicationCategories, fields.category)) throw new WorkflowError("Choose a membership category.");
  return fields;
}

const isoDate = /^\d{4}-\d{2}-\d{2}$/;
const realDate = (value: string) => isoDate.test(value) && new Date(value + "T00:00:00Z").toISOString().slice(0, 10) === value;

/** Every reason the application cannot be submitted yet, in form order. An empty list means it can. */
export function submissionProblems(fields: ApplicationFields, today: string): string[] {
  const problems: string[] = [];
  for (const key of requiredText) if (!fields[key]) problems.push(`Enter ${textFields[key].label}.`);
  if (fields.dateOfBirth && (!realDate(fields.dateOfBirth) || fields.dateOfBirth > addYears(today, -18) || fields.dateOfBirth < addYears(today, -100))) {
    problems.push("Enter a valid date of birth. Applicants must be at least 18.");
  }
  for (const key of ["phone", "alternativePhone", "refereePhone"] as const) {
    if (fields[key] && !phoneFormat.test(fields[key])) problems.push(`Enter ${textFields[key].label} using digits, for example +256 772 000111.`);
  }
  if (fields.refereeEmail && !emailFormat.test(fields.refereeEmail)) problems.push("Enter a valid email address for your supervisor.");
  if (fields.experienceYears) {
    const years = Number(fields.experienceYears);
    if (!/^\d{1,2}$/.test(fields.experienceYears)) problems.push("Enter your years of experience as a whole number.");
    else if (years < minimumExperienceYears) problems.push(`Membership needs at least ${minimumExperienceYears} year of audit, risk or control experience.`);
  }
  const year = Number(today.slice(0, 4));
  if (fields.graduationYear && (!/^\d{4}$/.test(fields.graduationYear) || Number(fields.graduationYear) > year || Number(fields.graduationYear) < year - 80)) {
    problems.push("Enter the year you completed your highest qualification, for example 2019.");
  }
  if (fields.gender && !Object.hasOwn(genders, fields.gender)) problems.push("Choose a gender option.");
  if (fields.hasDisciplinaryRecord && fields.hasDisciplinaryRecord !== "yes" && fields.hasDisciplinaryRecord !== "no") {
    problems.push("Say whether you have a disciplinary record.");
  }
  if (fields.hasDisciplinaryRecord === "yes" && !fields.disciplinaryDetails) problems.push(`Enter ${textFields.disciplinaryDetails.label}.`);
  if (fields.forgotMemberNumber && fields.previousMemberNumber) problems.push("Either give your previous membership number or tick that you have forgotten it, not both.");
  for (const [key, text] of Object.entries(declarations)) if (!fields[key as FlagField]) problems.push(`Tick: ${text}`);
  return problems;
}

function addYears(date: string, years: number): string {
  return `${Number(date.slice(0, 4)) + years}${date.slice(4)}`;
}

/** Documents applicants upload (§4: photo, highest academic certificate and one supervisor reference are confirmed). */
export const documentKinds = {
  photo: { label: "Passport-size photo", required: true, types: ["image/jpeg", "image/png"], maxBytes: 2 * 1024 * 1024, accept: "JPEG or PNG, up to 2 MB" },
  academicCertificate: { label: "Highest academic certificate", required: true, types: ["application/pdf"], maxBytes: 4 * 1024 * 1024, accept: "PDF, up to 4 MB" },
  refereeLetter: { label: "Supervisor's reference letter", required: true, types: ["application/pdf"], maxBytes: 4 * 1024 * 1024, accept: "PDF, up to 4 MB" },
  professionalCertificates: { label: "Professional certificates", required: false, types: ["application/pdf"], maxBytes: 4 * 1024 * 1024, accept: "PDF, up to 4 MB" },
  cv: { label: "CV", required: false, types: ["application/pdf"], maxBytes: 4 * 1024 * 1024, accept: "PDF, up to 4 MB" },
} as const;
export type DocumentKind = keyof typeof documentKinds;

export function isDocumentKind(value: unknown): value is DocumentKind {
  return typeof value === "string" && Object.hasOwn(documentKinds, value);
}

/**
 * The file's real type, read from its first bytes rather than trusted from
 * its name or the browser: `%PDF-`, JPEG's FF D8 FF, or PNG's signature.
 */
export function sniffType(bytes: Uint8Array): string | null {
  const starts = (...signature: number[]) => signature.every((b, i) => bytes[i] === b);
  if (starts(0x25, 0x50, 0x44, 0x46, 0x2d)) return "application/pdf";
  if (starts(0xff, 0xd8, 0xff)) return "image/jpeg";
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  return null;
}

/** Checks an uploaded file for its slot and returns its real content type. */
export function checkDocument(kind: DocumentKind, bytes: Uint8Array): string {
  const rule = documentKinds[kind];
  if (bytes.length === 0) throw new WorkflowError("That file is empty. Choose the file again.");
  if (bytes.length > rule.maxBytes) throw new WorkflowError(`${rule.label}: the file is too large (${rule.accept}).`);
  const type = sniffType(bytes);
  if (!type || !(rule.types as readonly string[]).includes(type)) throw new WorkflowError(`${rule.label}: upload a ${rule.accept.split(",")[0]} file.`);
  return type;
}

/** Keeps a readable, safe version of the uploaded file's name for staff. */
export function cleanFileName(name: unknown): string {
  const text = typeof name === "string" ? name.normalize("NFC").replace(/[^\p{L}\p{N} ._()-]/gu, "").trim() : "";
  return text.slice(-120) || "document";
}

export function missingDocuments(uploaded: Partial<Record<DocumentKind, unknown>>): DocumentKind[] {
  return (Object.keys(documentKinds) as DocumentKind[]).filter(kind => documentKinds[kind].required && !uploaded[kind]);
}

/**
 * Where an application stands. Applicants edit only `draft` and `returned`.
 * A Membership officer reviews `submitted` ones and recommends them;
 * Management decides `recommended` ones (§1: two people for approvals).
 */
export const applicationStates = {
  draft: "Not yet submitted",
  submitted: "Awaiting review",
  returned: "Returned for correction",
  recommended: "Awaiting approval",
  approved: "Approved",
  rejected: "Not approved",
} as const;
export type ApplicationState = keyof typeof applicationStates;

export function isApplicationState(value: unknown): value is ApplicationState {
  return typeof value === "string" && Object.hasOwn(applicationStates, value);
}

/** Whether the applicant may change answers and documents. */
export function applicantCanEdit(state: unknown): boolean {
  return (state ?? "draft") === "draft" || state === "returned";
}

/** IIA Uganda aims to decide applications within 7 days of submission (§3). */
export const turnaroundDays = 7;

/** Whole days between submission and now, for the review queue. */
export function daysWaiting(submittedAt: Date, now: Date): number {
  return Math.max(0, Math.floor((now.getTime() - submittedAt.getTime()) / 86_400_000));
}

/** What the Membership officer confirms before recommending an application. */
export const reviewChecks = {
  identity: "Name, date of birth and ID details look genuine and consistent",
  photo: "The photo is a clear, recent passport-size likeness",
  academic: "The academic certificate is readable and matches the qualification given",
  experience: `At least ${minimumExperienceYears} year of audit, risk or control experience is shown`,
  reference: "The supervisor's reference is signed and supports the application",
  declarations: "The disciplinary declaration has been considered",
} as const;
export type ReviewCheck = keyof typeof reviewChecks;
export type ReviewChecks = Record<ReviewCheck, boolean>;

/** Ticks as sent by the reviewer; anything other than `true` is unticked. */
export function readChecks(input: unknown): ReviewChecks {
  const source = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  return Object.fromEntries(Object.keys(reviewChecks).map(key => [key, source[key] === true])) as ReviewChecks;
}

export function uncheckedItems(checks: Partial<ReviewChecks> | undefined): ReviewCheck[] {
  return (Object.keys(reviewChecks) as ReviewCheck[]).filter(key => checks?.[key] !== true);
}

export const noteLimit = 1000;

/** A message or reason written by staff. Required unless `optional`. */
export function readNote(value: unknown, label: string, optional = false): string {
  const text = typeof value === "string" ? value.trim().replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n") : "";
  if (!text && !optional) throw new WorkflowError(`Write ${label}.`);
  if (text.length > noteLimit) throw new WorkflowError(`Keep ${label} to ${noteLimit} characters.`);
  return text;
}

/**
 * IIA Uganda's own reference for a member who joined online, per Kampala
 * calendar year, for example IIAU-2027-00042. It is not a membership number:
 * those are issued by IIA Global (§3) and linked once Global registers the member.
 */
export function formatLocalId(year: number, sequence: number): string {
  if (!Number.isInteger(sequence) || sequence < 1 || sequence > 99_999) throw new Error("Local reference sequence out of range.");
  return `IIAU-${year}-${String(sequence).padStart(5, "0")}`;
}

/** Columns of the file sent to IIA Global to register newly approved members. */
export const globalExportColumns = [
  "iia_uganda_reference", "title", "full_name", "email", "phone", "date_of_birth", "gender", "nationality",
  "employer", "job_title", "membership_category", "highest_qualification", "professional_qualifications",
  "existing_global_id", "approved_on",
] as const;

/** The joining fee invoiced on submission (confirmed UGX 500,000), read from configuration so it can change without a release. */
export function applicationFee(env: Record<string, string | undefined> = process.env): number | null {
  const raw = env.IIA_APPLICATION_FEE_UGX?.trim();
  if (!raw || !/^\d{1,9}$/.test(raw) || Number(raw) <= 0) return null;
  return Number(raw);
}
