import { runCertificates } from "@/features/certificates/service";
import { cronAuthorised } from "@/lib/cron";

export const dynamic = "force-dynamic";
/** A large conference can mean a thousand certificates on its first morning. */
export const maxDuration = 300;

/** Daily certificate run, called by Vercel Cron. */
export async function GET(request: Request) {
  if (!cronAuthorised(request)) return Response.json({ message: "Not authorised." }, { status: 401 });
  try {
    return Response.json(await runCertificates());
  } catch (error) {
    console.error("Certificate run failed", (error as { code?: string })?.code ?? "unexpected");
    return Response.json({ message: "The certificate run failed." }, { status: 500 });
  }
}
