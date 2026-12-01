"use server";

import { registerForEvent } from "@/features/registrations/service";
import type { RegistrationInput } from "@/features/registrations/model";
import { WorkflowError } from "@/lib/staff/error";

export async function submitRegistration(slug: string, input: RegistrationInput) {
  try {
    return { ok: true as const, value: await registerForEvent(slug, input) };
  } catch (error) {
    if (error instanceof WorkflowError) return { ok: false as const, message: error.message };
    console.error("Registration failed", (error as { code?: string })?.code ?? "unexpected");
    return { ok: false as const, message: "Registration is temporarily unavailable. Please try again in a few minutes." };
  }
}
