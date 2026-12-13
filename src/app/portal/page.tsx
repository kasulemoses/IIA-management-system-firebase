import type { Metadata } from "next";
import { browserAuthConfig } from "@/lib/firebase/browser-config";
import { MemberPortal } from "./member-portal";

export const dynamic = "force-dynamic";
// Sign-in links carry a one-time code in the address: keep it out of search engines and referrers.
export const metadata: Metadata = { title: "Member portal", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default function PortalPage() {
  const config = browserAuthConfig();
  if (!config) return <h1 className="text-2xl font-semibold">The member portal is temporarily unavailable.</h1>;
  return <MemberPortal config={config} />;
}
