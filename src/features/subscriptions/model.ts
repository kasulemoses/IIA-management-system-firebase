import type { MemberStatus } from "../members/model.ts";

/**
 * Membership billing (questionnaire §2, §3). The membership year runs from
 * 1 June to 31 May; a year is named by both calendar years, e.g. "2026/27".
 */
export interface MembershipYear { start: number; label: string; from: string; to: string }

export function yearStarting(start: number): MembershipYear {
  return { start, label: `${start}/${String(start + 1).slice(-2)}`, from: `${start}-06-01`, to: `${start + 1}-05-31` };
}

/** The membership year a date (YYYY-MM-DD) falls in. */
export function membershipYear(date: string): MembershipYear {
  const year = Number(date.slice(0, 4));
  return yearStarting(Number(date.slice(5, 7)) >= 6 ? year : year - 1);
}

/** Members can pay for the coming year from 1 April, two months before the year ends (assumed). */
export const renewalOpensMonthDay = "04-01";

/** A membership lapsed for more than this many years pays the reactivation fee too (§3). */
export const reactivationAfterYears = 2;

/** Confirmed fees in UGX (§2), overridable through configuration if IIA changes them. */
export function subscriptionFees(env: Record<string, string | undefined> = process.env) {
  const read = (raw: string | undefined, fallback: number) => {
    const text = raw?.trim();
    return text && /^\d{1,9}$/.test(text) && Number(text) > 0 ? Number(text) : fallback;
  };
  return {
    subscription: read(env.IIA_SUBSCRIPTION_FEE_UGX, 450_000),
    reactivation: read(env.IIA_REACTIVATION_FEE_UGX, 200_000),
  };
}

export interface RenewalLine { description: string; amountUgx: number }

export type RenewalOffer =
  | { kind: "due"; year: MembershipYear; reactivation: boolean; lines: RenewalLine[]; totalUgx: number }
  | { kind: "paid"; through: string; opensOn: string }
  | { kind: "contact"; reason: string };

function addYears(date: string, years: number) {
  return `${Number(date.slice(0, 4)) + years}${date.slice(4)}`;
}

/**
 * What a member may pay for today. Missed years are not billed: renewing pays
 * for the current membership year (§2: no late penalties). Suspended and
 * cancelled members are reinstated by the Membership office instead.
 */
export function renewalOffer(member: { status: MemberStatus; paidThrough: string | null }, today: string,
  fees = subscriptionFees()): RenewalOffer {
  if (member.status === "suspended") return { kind: "contact", reason: "Your membership is suspended. Contact the Membership office about renewing." };
  if (member.status === "cancelled") return { kind: "contact", reason: "This membership has ended. Contact the Membership office to be reinstated." };
  const current = membershipYear(today);
  let year = current;
  if (member.paidThrough && member.paidThrough >= current.to) {
    const opensOn = `${current.start + 1}-${renewalOpensMonthDay}`;
    const next = yearStarting(current.start + 1);
    if (member.paidThrough >= next.to || today < opensOn) {
      return { kind: "paid", through: member.paidThrough, opensOn: member.paidThrough >= next.to ? `${next.start + 1}-${renewalOpensMonthDay}` : opensOn };
    }
    year = next;
  }
  const reactivation = Boolean(member.paidThrough && addYears(member.paidThrough, reactivationAfterYears) < today);
  const lines: RenewalLine[] = [{ description: `Annual subscription ${year.label} (1 June ${year.start} to 31 May ${year.start + 1})`, amountUgx: fees.subscription }];
  if (reactivation) lines.push({ description: `Reactivation fee (membership lapsed more than ${reactivationAfterYears} years)`, amountUgx: fees.reactivation });
  return { kind: "due", year, reactivation, lines, totalUgx: lines.reduce((sum, l) => sum + l.amountUgx, 0) };
}

/** The paid-through date after paying for `year`: never earlier than what the member already had. */
export function paidThroughAfter(current: string | null, year: MembershipYear): string {
  return current && current > year.to ? current : year.to;
}

/** One subscription invoice per member per membership year. */
export const subscriptionId = (memberId: string, yearStart: number) => `${memberId}-${yearStart}`;

/** The membership year a subscription invoice pays for, from its source. */
export function subscriptionYear(source: { yearStart?: unknown }): MembershipYear {
  const start = Number(source.yearStart);
  if (!Number.isInteger(start)) throw new Error("Subscription invoice without a membership year.");
  return yearStarting(start);
}
