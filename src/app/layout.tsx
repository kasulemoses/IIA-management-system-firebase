import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";

export const metadata: Metadata = { title: { default: "Events | IIA Uganda", template: "%s | IIA Uganda" } };

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en-UG">
      <body className="min-h-screen bg-stone-50 text-slate-900 antialiased">
        <header className="border-b border-teal-900 bg-teal-950 text-white print:hidden">
          <div className="mx-auto flex max-w-4xl items-center justify-between px-6 py-5">
            <Link href="/events" className="text-lg font-semibold tracking-wide">IIA Uganda</Link>
            <nav aria-label="Site" className="flex gap-5 text-sm">
              <Link href="/portal" className="underline underline-offset-4">Member portal</Link>
              <Link href="/staff" className="underline underline-offset-4">Staff workspace</Link>
            </nav>
          </div>
        </header>
        <main className="mx-auto max-w-4xl px-6 py-12 sm:py-16 print:max-w-none print:p-0">{children}</main>
      </body>
    </html>
  );
}
