"use server";

import { memberPortal, openMyDocument, requestSignInLink } from "@/features/portal/service";
import type { PortalDocument } from "@/features/portal/model";
import { result } from "@/lib/staff/result";

export async function sendSignInLink(email: string) {
  return result(requestSignInLink(email));
}
export async function getMyPortal(token: string) {
  return result(memberPortal(token));
}
export async function openDocument(token: string, kind: PortalDocument, slug: string) {
  return result(openMyDocument(token, kind, slug));
}
