import type { Metadata } from "next";
import { StaffPortal } from "./staff-portal";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Staff workspace", robots: { index: false, follow: false } };

export default function StaffPage() {
  const projectId = process.env.FIREBASE_PROJECT_ID;
  const emulator = process.env.FIREBASE_AUTH_EMULATOR_HOST;
  const apiKey = process.env.FIREBASE_API_KEY;
  if (!projectId || (!apiKey && !emulator) ||
      (emulator && (process.env.VERCEL || !projectId.startsWith("demo-") || !/^127\.0\.0\.1:\d+$/.test(emulator)))) {
    return <h1 className="text-2xl">Staff sign-in is temporarily unavailable.</h1>;
  }
  return <StaffPortal config={{ projectId, apiKey: apiKey || "demo-api-key", emulator }} />;
}
