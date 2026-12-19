import "server-only";
import { isPhonePeEnabled } from "./phonepe";

// Which gateway takes payments. One env var swaps it; no code change:
//   PAYMENT_PROVIDER=razorpay | phonepe | mock
// Unset keeps the previous behaviour (PhonePe if configured, else mock).
export type PaymentProvider = "mock" | "razorpay" | "phonepe";

// Only the local development database has the mock installment RPC.
export function localMockInstallments() {
  return process.env.NODE_ENV === "development" &&
    process.env.PAYMENT_PROVIDER === "mock" &&
    (process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL) === "http://127.0.0.1:54321";
}

export function paymentProvider(): PaymentProvider {
  const p = process.env.PAYMENT_PROVIDER?.trim().toLowerCase();
  if (p === "razorpay" || p === "phonepe" || p === "mock") return p;
  return isPhonePeEnabled() ? "phonepe" : "mock";
}
