import { formatEventTime } from "./event-time";

export function EventDetails({ title, startsAt, venue, description }: {
  title: string; startsAt: Date; venue: string; description: string;
}) {
  return (
    <article>
      <h1 className="my-6 text-4xl font-semibold tracking-tight">{title}</h1>
      <p><time dateTime={startsAt.toISOString()}>{formatEventTime(startsAt)}</time></p>
      <p>{venue}</p>
      <p className="mt-8 max-w-prose whitespace-pre-line leading-7">{description}</p>
    </article>
  );
}
