const kampalaDate = new Intl.DateTimeFormat("en-UG", { timeZone: "Africa/Kampala", day: "numeric", month: "long", year: "numeric" });
const kampalaDateTime = new Intl.DateTimeFormat("en-UG", {
  timeZone: "Africa/Kampala", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit",
});
const isoDate = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Kampala", year: "numeric", month: "2-digit", day: "2-digit" });

/** A calendar date in Kampala, for example "12 January 2027". */
export function formatKampalaDate(value: Date | string): string {
  return kampalaDate.format(new Date(value));
}

/** A compact date and time in Kampala, for activity lists. */
export function formatKampalaDateTime(value: Date | string): string {
  return `${kampalaDateTime.format(new Date(value))} EAT`;
}

/** Today's Kampala date as YYYY-MM-DD, for date input bounds. */
export function kampalaToday(now = new Date()): string {
  return isoDate.format(now);
}
