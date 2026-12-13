import { timingSafeEqual } from "node:crypto";
import { runRenewals } from "@/features/subscriptions/renewal-run";

export const dynamic = "force-dynamic";
/** The run touches every owing member; allow it time on busy days. */
export const maxDuration = 300;

/**
 * Daily renewal run, called by Vercel Cron with `Authorization: Bearer
 * $CRON_SECRET`. Refused when the secret is unset, so it cannot be opened
 * by accident.
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET ?? "";
  const given = request.headers.get("authorization") ?? "";
  const expected = `Bearer ${secret}`;
  const authorised = secret.length >= 16 && given.length === expected.length &&
    timingSafeEqual(Buffer.from(given), Buffer.from(expected));
  if (!authorised) return Response.json({ message: "Not authorised." }, { status: 401 });
  try {
    return Response.json(await runRenewals());
  } catch (error) {
    console.error("Renewal run failed", (error as { code?: string })?.code ?? "unexpected");
    return Response.json({ message: "The renewal run failed." }, { status: 500 });
  }
}
