import { emptyFields } from "../../src/features/applications/model.ts";

/** Answers that satisfy every submission rule, for tests to start from. */
export const completeFields = () => ({
  ...emptyFields(), title: "Ms", fullName: "Sarah Nakato", dateOfBirth: "1990-04-12", nationality: "Ugandan", idNumber: "CM90012345ABCD",
  phone: "+256 772 123456", address: "Plot 5, Kampala", employer: "Example Audit Ltd", jobTitle: "Internal auditor", experienceYears: "4",
  institution: "Makerere University", qualification: "BCom (Accounting)", graduationYear: "2012",
  refereeName: "John Okello", refereePosition: "Head of Audit", refereeOrganisation: "Example Audit Ltd",
  refereeEmail: "john@example.test", refereePhone: "+256 700 111222", hasDisciplinaryRecord: "no",
  declareEthics: true, declareAccurate: true, declareDataUse: true, declareServiceMessages: true,
});
