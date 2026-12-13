import "server-only";

/**
 * Absolute origin for links in emails. Configured, never taken from request
 * headers, so a forged Host header cannot redirect recipients elsewhere.
 */
export function siteUrl(): string {
  const configured = process.env.SITE_URL?.trim();
  if (configured) return new URL(configured).origin;
  if (process.env.VERCEL_URL) return `https://${process.env.VERCEL_URL}`;
  return "http://localhost:3000";
}
