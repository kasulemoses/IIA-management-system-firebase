import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";

export const metadata: Metadata = { title: { default: "Events | IIA Uganda", template: "%s | IIA Uganda" } };

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en-UG">
      <body className="min-h-screen text-slate-900 antialiased">
        {/* Pinned on wider screens only: on a phone the two-row header would cover too much of the page. */}
        <header className="z-10 border-b border-slate-200 bg-white/90 backdrop-blur sm:sticky sm:top-0 print:hidden">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-6 gap-y-3 px-4 py-3 sm:px-6">
            <Link href="/events" className="flex items-center gap-3" aria-label="IIA Uganda home">
              <span className="logo-tile" aria-hidden="true">IIA</span>
              <span className="leading-tight">
                <span className="block font-semibold text-slate-900">IIA Uganda</span>
                <span className="hidden text-sm text-slate-500 sm:block">Institute of Internal Auditors</span>
              </span>
            </Link>
            <nav aria-label="Site" className="flex items-center gap-1 text-[0.95rem] sm:gap-2">
              <Link href="/events" className="rounded-md px-2.5 py-2 text-slate-700 hover:bg-slate-100 hover:text-slate-900">Events</Link>
              <Link href="/apply" className="rounded-md px-2.5 py-2 text-slate-700 hover:bg-slate-100 hover:text-slate-900">Join</Link>
              <Link href="/staff" className="rounded-md px-2.5 py-2 text-slate-700 hover:bg-slate-100 hover:text-slate-900">Staff</Link>
              <Link href="/portal" className="btn btn-primary ml-1 px-3.5 sm:px-4">Member portal</Link>
            </nav>
          </div>
        </header>
        <main className="mx-auto max-w-5xl px-4 py-10 sm:px-6 sm:py-14 print:max-w-none print:p-0">{children}</main>
        <footer className="border-t border-slate-200 print:hidden">
          <div className="mx-auto max-w-6xl px-4 py-6 text-sm text-slate-500 sm:px-6">
            © {new Date().getFullYear()} Institute of Internal Auditors Uganda
          </div>
        </footer>
      </body>
    </html>
  );
}
