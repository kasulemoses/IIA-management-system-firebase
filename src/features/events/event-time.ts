const eventDate = new Intl.DateTimeFormat("en-UG", {
  timeZone: "Africa/Kampala", weekday: "long", day: "numeric",
  month: "long", year: "numeric", hour: "numeric", minute: "2-digit",
});

export function formatEventTime(date: Date): string {
  return `${eventDate.format(date)} EAT`;
}
