import { timingSafeEqual } from "node:crypto";

/**
 * Whether a request comes from Vercel Cron: `Authorization: Bearer
 * $CRON_SECRET`. Refused when the secret is unset or short, so a scheduled
 * route can never be opened by accident.
 */
export function cronAuthorised(request: Request): boolean {
  const secret = process.env.CRON_SECRET ?? "";
  const given = request.headers.get("authorization") ?? "";
  const expected = `Bearer ${secret}`;
  return secret.length >= 16 && given.length === expected.length && timingSafeEqual(Buffer.from(given), Buffer.from(expected));
}
