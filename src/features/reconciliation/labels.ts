import type { PaymentMethod } from "../payments/model.ts";

/** Labels shared with the browser, kept apart from the statement parser. */
export const statementSources = {
  mtn: "MTN Mobile Money statement",
  airtel: "Airtel Money statement",
  bank: "Bank statement",
} as const satisfies Partial<Record<PaymentMethod, string>>;
export type StatementSource = keyof typeof statementSources;

export const matchLabels = {
  recorded: "Already recorded",
  match: "Matches an invoice",
  suggested: "Possible match",
  check: "Needs checking",
  unmatched: "No invoice found",
} as const;
