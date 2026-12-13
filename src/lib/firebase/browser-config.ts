import "server-only";

/** What a browser needs to start Firebase Auth. */
export interface BrowserAuthConfig { projectId: string; apiKey: string; emulator?: string }

/**
 * Firebase settings for sign-in pages, or null when sign-in cannot be offered
 * safely. The Auth emulator is accepted only on this machine with a demo project.
 */
export function browserAuthConfig(): BrowserAuthConfig | null {
  const projectId = process.env.FIREBASE_PROJECT_ID;
  const emulator = process.env.FIREBASE_AUTH_EMULATOR_HOST;
  const apiKey = process.env.FIREBASE_API_KEY;
  if (!projectId || (!apiKey && !emulator) ||
      (emulator && (process.env.VERCEL || !projectId.startsWith("demo-") || !/^127\.0\.0\.1:\d+$/.test(emulator)))) {
    return null;
  }
  return { projectId, apiKey: apiKey || "demo-api-key", ...(emulator ? { emulator } : {}) };
}
