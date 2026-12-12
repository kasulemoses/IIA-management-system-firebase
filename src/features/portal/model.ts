import type { MemberStatus } from "../members/model.ts";

/** How long a member waits before another sign-in link is sent to the same address. */
export const linkResendSeconds = 60;

/** What members see about their standing (§6.1: membership status first). */
export const standing: Record<MemberStatus, { title: string; detail: string; tone: "good" | "warning" | "stop" }> = {
  active: { title: "Active", detail: "You are in good standing and receive member prices at IIA Uganda events.", tone: "good" },
  expired: {
    title: "Expired",
    detail: "Your membership needs renewing. Member prices and good-standing letters are available again once it is renewed.",
    tone: "warning",
  },
  suspended: { title: "Suspended", detail: "Your membership is suspended. Contact IIA Uganda for details.", tone: "stop" },
  cancelled: { title: "Cancelled", detail: "This membership has ended. Contact IIA Uganda if you would like to be reinstated.", tone: "stop" },
};

/** Shown instead of "Active" while an unpaid member is within the grace period after 31 May. */
export const graceStanding = {
  title: "Renewal overdue",
  detail: "Your membership is still active and you keep member prices during the grace period. Renew below to stay a member.",
  tone: "warning",
} as const;

/**
 * Builds the sign-in link sent to a member. Firebase generates a one-time
 * code; the link brings the member straight back to the portal, where the
 * browser completes sign-in, so no Firebase-hosted page is involved.
 */
export function portalSignInUrl(generatedLink: string, site: string, apiKey: string, path = "/portal"): string {
  const code = new URL(generatedLink).searchParams.get("oobCode");
  if (!code) throw new Error("Firebase did not return a sign-in code.");
  const url = new URL(path, site);
  url.search = new URLSearchParams({ mode: "signIn", oobCode: code, apiKey }).toString();
  return url.toString();
}

/** Whether a sign-in link may be sent now, given when the last one was. */
export function mayResend(lastSentAt: Date | null, now: Date): boolean {
  return !lastSentAt || now.getTime() - lastSentAt.getTime() >= linkResendSeconds * 1000;
}

export type PortalDocument = "ticket" | "invoice" | "receipt";
