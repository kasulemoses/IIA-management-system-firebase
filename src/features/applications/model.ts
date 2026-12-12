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

export const applicationStates = {
  draft: "Not yet submitted",
  submitted: "Submitted",
} as const;
export type ApplicationState = keyof typeof applicationStates;

/** The joining fee invoiced on submission (confirmed UGX 500,000), read from configuration so it can change without a release. */
export function applicationFee(env: Record<string, string | undefined> = process.env): number | null {
  const raw = env.IIA_APPLICATION_FEE_UGX?.trim();
  if (!raw || !/^\d{1,9}$/.test(raw) || Number(raw) <= 0) return null;
  return Number(raw);
}
