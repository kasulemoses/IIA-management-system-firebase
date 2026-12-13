"use server";

import { memberPortal, openMyDocument, requestSignInLink } from "@/features/portal/service";
import type { PortalDocument } from "@/features/portal/model";
import { confirmEmailChange, updateMyProfile, withdrawMyRequest } from "@/features/portal/profile-service";
import type { ProfileFields } from "@/features/portal/profile-model";
import { myCpd, openMyCertificate } from "@/features/certificates/service";
import { issueLetter, myLetters, openMyLetter } from "@/features/letters/service";
import { myRenewal, startRenewal } from "@/features/subscriptions/service";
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
export async function saveProfile(token: string, fields: ProfileFields) {
  return result(updateMyProfile(token, fields));
}
export async function withdrawRequest(token: string) {
  return result(withdrawMyRequest(token));
}
export async function confirmNewEmail(confirmToken: string) {
  return result(confirmEmailChange(confirmToken));
}
export async function getMyRenewal(token: string) {
  return result(myRenewal(token));
}
export async function renewMembership(token: string) {
  return result(startRenewal(token));
}
export async function getMyLetters(token: string) {
  return result(myLetters(token));
}
export async function requestLetter(token: string, addressee: string) {
  return result(issueLetter(token, addressee));
}
export async function openLetter(token: string, letterNumber: string) {
  return result(openMyLetter(token, letterNumber));
}
export async function getMyCpd(token: string) {
  return result(myCpd(token));
}
export async function openCertificate(token: string, number: string) {
  return result(openMyCertificate(token, number));
}
