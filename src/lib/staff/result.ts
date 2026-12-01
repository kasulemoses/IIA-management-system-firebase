import "server-only";
import { WorkflowError } from "./error.ts";

export async function result<T>(work: Promise<T>) {
  try {
    return { ok: true as const, value: await work };
  } catch (error) {
    if (error instanceof WorkflowError) return { ok: false as const, message: error.message };
    console.error("Staff request failed", (error as { code?: string })?.code ?? "unexpected");
    return { ok: false as const, message: "The staff service is temporarily unavailable. Please try again." };
  }
}
