"use server";

import { approvePayment, listPayments, lookupInvoice, recordPayment, rejectPayment } from "@/features/payments/service";
import type { PaymentInput } from "@/features/payments/model";
import { result } from "@/lib/staff/result";

export async function getPayments(token: string) {
  return result(listPayments(token));
}
export async function findInvoice(token: string, number: string) {
  return result(lookupInvoice(token, number));
}
export async function addPayment(token: string, input: PaymentInput) {
  return result(recordPayment(token, input));
}
export async function approve(token: string, paymentId: string) {
  return result(approvePayment(token, paymentId));
}
export async function reject(token: string, paymentId: string, reason: string) {
  return result(rejectPayment(token, paymentId, reason));
}
