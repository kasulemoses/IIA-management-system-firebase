import { letterStatusLabels, type LetterStatus } from "./model";

const tones: Record<LetterStatus, string> = {
  valid: "bg-emerald-100 text-emerald-900",
  expired: "bg-amber-100 text-amber-900",
  withdrawn: "bg-red-100 text-red-900",
};

export function LetterStatusBadge({ status }: { status: LetterStatus }) {
  return <span className={`inline-block rounded px-2 py-0.5 text-sm font-semibold ${tones[status]}`}>{letterStatusLabels[status]}</span>;
}
