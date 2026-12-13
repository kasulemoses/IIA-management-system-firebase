"use client";

export function PrintButton() {
  return <button onClick={() => window.print()} className="mt-8 rounded border border-teal-900 px-4 py-2 font-semibold text-teal-900 print:hidden">
    Print or save as PDF</button>;
}
