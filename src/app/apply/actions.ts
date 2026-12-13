"use server";

import {
  myApplication, removeDocument, requestApplicationLink, saveApplication, submitApplication, uploadDocument,
} from "@/features/applications/service";
import { result } from "@/lib/staff/result";

export async function sendApplicationLink(email: string) {
  return result(requestApplicationLink(email));
}
export async function getMyApplication(token: string) {
  return result(myApplication(token));
}
export async function saveMyApplication(token: string, fields: unknown) {
  return result(saveApplication(token, fields));
}
/** The file travels as form data: `kind` names the document slot and `file` holds it. */
export async function uploadMyDocument(token: string, form: FormData) {
  return result(uploadDocument(token, form.get("kind"), form.get("file")));
}
export async function removeMyDocument(token: string, kind: string) {
  return result(removeDocument(token, kind));
}
export async function submitMyApplication(token: string) {
  return result(submitApplication(token));
}
