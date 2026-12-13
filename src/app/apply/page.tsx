import type { Metadata } from "next";
import { browserAuthConfig } from "@/lib/firebase/browser-config";
import { Applicant } from "./applicant";

export const dynamic = "force-dynamic";
// Sign-in links carry a one-time code in the address: keep it out of search engines and referrers.
export const metadata: Metadata = { title: "Apply for membership", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default function ApplyPage() {
  const config = browserAuthConfig();
  if (!config) return <h1 className="text-2xl font-semibold">Membership applications are temporarily unavailable.</h1>;
  return <Applicant config={config} />;
}
