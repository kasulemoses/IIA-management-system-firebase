import { runRenewals } from "@/features/subscriptions/renewal-run";
import { cronAuthorised } from "@/lib/cron";

export const dynamic = "force-dynamic";
/** The run touches every owing member; allow it time on busy days. */
export const maxDuration = 300;

/** Daily renewal run, called by Vercel Cron. */
export async function GET(request: Request) {
  if (!cronAuthorised(request)) return Response.json({ message: "Not authorised." }, { status: 401 });
  try {
    return Response.json(await runRenewals());
  } catch (error) {
    console.error("Renewal run failed", (error as { code?: string })?.code ?? "unexpected");
    return Response.json({ message: "The renewal run failed." }, { status: 500 });
  }
}
