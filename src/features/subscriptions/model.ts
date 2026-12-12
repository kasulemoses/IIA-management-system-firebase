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

/** After 31 May an unpaid member keeps their benefits for this many months (confirmed: 3), then expires. */
export const graceMonths = 3;

const daysInMonth = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();

/** The last day of grace for a paid-through date: 31 May becomes 31 August. */
export function graceEnds(paidThrough: string): string {
  const [y, m, d] = paidThrough.split("-").map(Number);
  const monthEnd = d === daysInMonth(y, m);
  const total = m - 1 + graceMonths;
  const year = y + Math.floor(total / 12), month = total % 12 + 1;
  const day = monthEnd ? daysInMonth(year, month) : Math.min(d, daysInMonth(year, month));
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

type Standing = { status: MemberStatus; paidThrough: string | null };

/** The grace end date while an active member's paid period is over but grace is not; otherwise null. */
export function graceUntil(member: Standing, today: string): string | null {
  if (member.status !== "active" || !member.paidThrough || member.paidThrough >= today) return null;
  const end = graceEnds(member.paidThrough);
  return today <= end ? end : null;
}

/** Whether an active member's grace has run out, so the renewal run marks them expired. */
export function shouldExpire(member: Standing, today: string): boolean {
  return member.status === "active" && Boolean(member.paidThrough) && graceEnds(member.paidThrough!) < today;
}

/**
 * Renewal reminders for the year starting 1 June of `Y`, sent to active members
 * still paid only through 31 May of `Y` (assumed schedule; §3 leaves it Open).
 */
export const reminderStages = [
  { id: "open", monthDay: "04-01" },
  { id: "due", monthDay: "05-15" },
  { id: "grace", monthDay: "06-01" },
  { id: "final", monthDay: "08-01" },
] as const;
export type ReminderStage = (typeof reminderStages)[number]["id"];

/** The year whose renewals are being collected today (April to August), or null outside that season. */
export function renewalSeason(today: string): number | null {
  const month = Number(today.slice(5, 7));
  return month >= 4 && month <= 8 ? Number(today.slice(0, 4)) : null;
}

/**
 * The reminder to send today, given those already sent. Only the latest one
 * that has come due is sent, so a member who missed a run never gets several
 * at once; earlier stages count as sent with it.
 */
export function dueReminder(today: string, yearStart: number, sent: readonly string[]): ReminderStage | null {
  const due = reminderStages.filter(s => `${yearStart}-${s.monthDay}` <= today);
  const latest = due.at(-1);
  if (!latest) return null;
  const latestSentIndex = Math.max(-1, ...sent.map(id => reminderStages.findIndex(s => s.id === id)));
  return reminderStages.findIndex(s => s.id === latest.id) > latestSentIndex ? latest.id : null;
}

/** The email for one reminder stage. `portalUrl` is where the member renews. */
export function reminderEmail(stage: ReminderStage, name: string, yearStart: number, portalUrl: string, fees = subscriptionFees()) {
  const year = yearStarting(yearStart);
  const graceEnd = graceEnds(`${yearStart}-05-31`);
  const when = (date: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })
    .format(new Date(date + "T00:00:00Z"));
  const opening = {
    open: `Renewal of your IIA Uganda membership for ${year.label} is now open.`,
    due: `Your IIA Uganda membership is due for renewal on ${when(`${yearStart}-05-31`)}.`,
    grace: `Your IIA Uganda membership for ${year.label} has not been renewed yet. You keep your member benefits until ${when(graceEnd)}.`,
    final: `This is a final reminder: your IIA Uganda membership expires on ${when(graceEnd)} unless it is renewed.`,
  }[stage];
  return {
    subject: stage === "final" ? `Final reminder: renew your IIA Uganda membership by ${when(graceEnd)}` : `Renew your IIA Uganda membership for ${year.label}`,
    text: [
      `Dear ${name || "member"},`, "", opening, "",
      `The annual subscription is UGX ${fees.subscription.toLocaleString("en-UG")}. Sign in to the member portal at ${portalUrl} with this email address to get your invoice.`,
      "Your membership is renewed once Finance confirms your payment. If you have already paid, thank you, and please ignore this email.",
      "", "IIA Uganda",
    ].join("\n"),
  };
}
