import type { Metadata } from "next";
import { browserAuthConfig } from "@/lib/firebase/browser-config";
import { StaffPortal } from "./staff-portal";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Staff workspace", robots: { index: false, follow: false } };

export default function StaffPage() {
  const config = browserAuthConfig();
  if (!config) return <h1 className="text-2xl">Staff sign-in is temporarily unavailable.</h1>;
  return <StaffPortal config={config} />;
}
