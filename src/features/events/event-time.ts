const zone = "Africa/Kampala";
const eventDate = new Intl.DateTimeFormat("en-UG", {
  timeZone: zone, weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "numeric", minute: "2-digit",
});
const dayOnly = new Intl.DateTimeFormat("en-UG", { timeZone: zone, weekday: "long", day: "numeric", month: "long", year: "numeric" });
const timeOnly = new Intl.DateTimeFormat("en-UG", { timeZone: zone, hour: "numeric", minute: "2-digit" });
const dayKey = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" });
const money = new Intl.NumberFormat("en-UG", { maximumFractionDigits: 0 });

export function formatEventTime(date: Date): string {
  return `${eventDate.format(date)} EAT`;
}

/** "Thursday, 10 April 2030, 9:00 am – 5:00 pm EAT", or a date range for multi-day events. */
export function formatEventSchedule(start: Date, end: Date): string {
  if (end <= start) return formatEventTime(start);
  if (dayKey.format(start) === dayKey.format(end)) {
    return `${dayOnly.format(start)}, ${timeOnly.format(start)} – ${timeOnly.format(end)} EAT`;
  }
  return `${formatEventTime(start)} – ${formatEventTime(end)}`;
}

/** Whole-shilling amount, for example "UGX 1,500,000", or "Free". */
export function formatUgx(amount: number): string {
  return amount === 0 ? "Free" : `UGX ${money.format(amount)}`;
}
