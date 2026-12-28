"use server";

import crypto from "crypto";
import { cookies } from "next/headers";
import { createAdminClient } from "@/utils/supabase/admin";
import { createClient } from "@/utils/supabase/server";
import { emailSchema, passwordSchema, nameSchema, passwordDisallowsIdentity } from "@/domain/booking/schema";
import { notifySettled } from "@/domain/booking/notifySettled";
import { createDraftBooking, linkAndFinalize, confirmMockPayment, createPhonePePayment } from "@/domain/booking/service";
import { resolveCharge, type Charge, type DepositConfig } from "@/domain/booking/pricing";
import { phonePeInitiate, REDIRECT_BASE } from "@/lib/payment/phonepe";
import { paymentProvider, localMockInstallments } from "@/lib/payment/provider";
import { startRazorpayCheckout, verifyAndSettleCheckout, type CheckoutOrder } from "@/domain/booking/razorpayPayment";
import { sendBookingPendingEmail, sendBookingConfirmedEmail } from "@/lib/email";
import { sendVerifyEmail } from "@/lib/verifyEmail";
import { withTimeout } from "@/lib/withTimeout";
import { background } from "@/lib/after";
import { limitByIp } from "@/lib/rateLimit";
import { verifyPaymentSignature } from "@/lib/payment/razorpay";
import { tokenSigningSecret } from "@/lib/signing";

const DRAFT_COOKIE = "aa_draft";

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

// signInWithPassword establishes a session, but cookies written inside a
// value-returning Server Action don't reach the browser here (only a redirect
// commits them — see login/actions.ts). So the pay step can't rely on that
// session: authenticateBooking returns an HMAC-signed bearer of the linked user
// id, the client passes it back to the pay actions (exactly like the draft
// token), and they authorise off it — falling back to a real session if one is
// present. The bearer only authorises paying the caller's own finalized
// booking, and can't be forged without the service-role key.
const paySecret = tokenSigningSecret;
function signPay(userId: string) {
  const mac = crypto.createHmac("sha256", paySecret()).update(userId).digest("hex");
  return `${userId}.${mac}`;
}
function verifyPay(value: string | undefined | null): string | null {
  if (!value) return null;
  const dot = value.lastIndexOf(".");
  if (dot <= 0) return null;
  const userId = value.slice(0, dot);
  const mac = value.slice(dot + 1);
  const good = crypto.createHmac("sha256", paySecret()).update(userId).digest("hex");
  const a = Buffer.from(mac);
  const b = Buffer.from(good);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  return userId;
}
// The signed-in user id for the pay step: a real session if committed, else the
// signed bearer the client carries from verifyBookingOtp.
async function payUserId(supabase: ReturnType<typeof createClient>, payToken?: string): Promise<string | null> {
  const { data: { user } } = await supabase.auth.getUser();
  return user?.id ?? verifyPay(payToken);
}

async function setDraftCookie(token: string) {
  (await cookies()).set(DRAFT_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60,
  });
}

// The draft token is a per-guest bearer secret. Primary store is an httpOnly
// cookie; the client also holds it (from createDraft) as a fallback so the flow
// survives a reload/HMR blip.
async function draftTokenFrom(fallback?: string) {
  return (await cookies()).get(DRAFT_COOKIE)?.value ?? fallback ?? null;
}

// ── 1. Guest creates a booking draft (no account). Server prices it. ────────
export async function createDraft(raw: unknown): Promise<Result<{ bookingId: string; total: number; token: string }>> {
  if (!(await limitByIp("book-draft", 10, 60))) return { ok: false, error: "Too many requests. Please wait a minute." };
  try {
    const admin = createAdminClient();
    const { bookingId, draftToken, total } = await createDraftBooking(admin, raw);
    await setDraftCookie(draftToken);
    return { ok: true, bookingId, total, token: draftToken };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

// ── 2+3. Identity at checkout: sign in OR register (email+password), then link
// the draft and reserve seats (pending_payment). Seats are never consumed until
// a real user id is held. Returns the HMAC payToken bearer for the pay step.
export async function authenticateBooking(
  bookingId: string,
  raw: { name?: unknown; email: unknown; password: unknown; mode: "signin" | "register" },
  token?: string,
): Promise<Result<{ reference: string; payToken: string; coinBalance: number; total: number; priceAdult?: number; priceChild?: number; tax?: number }>> {
  if (!(await limitByIp("book-auth", 10, 60))) return { ok: false, error: "Too many attempts. Please wait a minute." };
  const email = emailSchema.safeParse(raw.email);
  if (!email.success) return { ok: false, error: "Invalid email." };
  if (typeof raw.password !== "string" || !raw.password) return { ok: false, error: "Enter your password." };

  const draftToken = await draftTokenFrom(token);
  if (!draftToken) return { ok: false, error: "Your booking session expired. Please start again." };

  const admin = createAdminClient();
  const { data: b } = await admin.from("bookings").select("id,draft_token,status").eq("id", bookingId).maybeSingle();
  if (!b || b.draft_token !== draftToken) return { ok: false, error: "Booking not found." };
  if (b.status !== "draft" && b.status !== "pending_auth")
    return { ok: false, error: "This booking can no longer be verified." };
  await admin.from("bookings").update({ contact_email: email.data, status: "pending_auth" }).eq("id", bookingId);

  const supabase = createClient(await cookies());
  let userId: string;
  if (raw.mode === "register") {
    const name = nameSchema.safeParse(raw.name);
    const pw = passwordSchema.safeParse(raw.password);
    if (!name.success) return { ok: false, error: name.error.issues[0]!.message };
    if (!pw.success) return { ok: false, error: pw.error.issues[0]!.message };
    if (!passwordDisallowsIdentity(pw.data, { name: name.data, email: email.data }))
      return { ok: false, error: "Password must not contain your name or email." };
    let created;
    try {
      created = await withTimeout(admin.auth.admin.createUser({
        email: email.data, password: pw.data, email_confirm: true, user_metadata: { first_name: name.data },
      }), 10000);
    } catch {
      return { ok: false, error: "That took too long — please try again." };
    }
    if (created.error || !created.data.user) {
      const msg = (created.error?.message ?? "").toLowerCase();
      if (msg.includes("already") || msg.includes("registered") || msg.includes("exists"))
        return { ok: false, error: "An account with this email already exists — switch to Sign in." };
      return { ok: false, error: "Could not create your account. Please try again." };
    }
    userId = created.data.user.id;
    background(sendVerifyEmail(userId, email.data));
    // No server-side sign-in: its cookie can't reach the browser from here
    // (see header) and BookingFlow signs the client in right after.
  } else {
    let res;
    try {
      res = await withTimeout(supabase.auth.signInWithPassword({ email: email.data, password: raw.password }), 10000);
    } catch {
      return { ok: false, error: "That took too long — please try again." };
    }
    if (res.error || !res.data.user) return { ok: false, error: "Email or password is incorrect." };
    userId = res.data.user.id;
  }

  return reserveForUser(admin, bookingId, draftToken, userId, email.data);
}

// Shared tail of authenticateBooking / finalizeAsCurrentUser: link the draft to
// the user and reserve seats (pending_payment), then mint the pay bearer.
async function reserveForUser(
  admin: ReturnType<typeof createAdminClient>,
  bookingId: string,
  draftToken: string,
  userId: string,
  email: string,
): Promise<Result<{ reference: string; payToken: string; coinBalance: number; total: number; priceAdult?: number; priceChild?: number; tax?: number }>> {
  try {
    const finalized = await linkAndFinalize(admin, bookingId, draftToken, userId);
    (await cookies()).delete(DRAFT_COOKIE);
    const payToken = signPay(userId); // authorises the pay step; session cookie doesn't survive this action
    // Non-blocking: a "we've held your spot" notice must not delay confirming
    // the reservation, and a mail failure must not fail a finalized booking.
    background(
      sendBookingPendingEmail({
        to: email,
        reference: finalized.reference,
        trekTitle: finalized.trek_title ?? "your trek",
        departureDate: finalized.departure_date,
        seats: finalized.adults + finalized.children,
        total: finalized.grand_total,
      }),
    );
    return {
      coinBalance: (await admin.rpc("travel_available", { _user: userId })).data ?? 0,
      ok: true, reference: finalized.reference, payToken, total: finalized.grand_total,
      priceAdult: finalized.price_adult, priceChild: finalized.price_child, tax: finalized.tax_amount,
    };
  } catch (e) {
    const reason = (e as Error).message;
    const msg = /room-sharing/i.test(reason)
      ? "Room sharing for this trek just changed. Check your rooms and total, then try again."
      : /seat/i.test(reason)
      ? "Those seats were just taken. Please pick another departure."
      : "Could not complete your booking. Please try again.";
    return { ok: false, error: msg };
  }
}

// ── 2+3 (signed-in). Already have a session: skip the email/password step and
// reserve seats for that user via the same linkAndFinalize path (no oversell).
export async function finalizeAsCurrentUser(
  bookingId: string,
  draftToken?: string,
): Promise<Result<{ reference: string; payToken: string; coinBalance: number; total: number; priceAdult?: number; priceChild?: number; tax?: number }>> {
  if (!(await limitByIp("book-auth", 10, 60))) return { ok: false, error: "Too many attempts. Please wait a minute." };
  const { data: { user } } = await createClient(await cookies()).auth.getUser();
  if (!user?.email) return { ok: false, error: "Please sign in to continue." };

  const token = await draftTokenFrom(draftToken);
  if (!token) return { ok: false, error: "Your booking session expired. Please start again." };

  const admin = createAdminClient();
  const { data: b } = await admin.from("bookings").select("id,draft_token,status").eq("id", bookingId).maybeSingle();
  if (!b || b.draft_token !== token) return { ok: false, error: "Booking not found." };
  if (b.status !== "draft" && b.status !== "pending_auth")
    return { ok: false, error: "This booking can no longer be verified." };
  await admin.from("bookings").update({ contact_email: user.email, status: "pending_auth" }).eq("id", bookingId);

  return reserveForUser(admin, bookingId, token, user.id, user.email);
}

// ── 4b. Start payment on the configured gateway (PAYMENT_PROVIDER).
// Returns a Razorpay checkout order, a redirectUrl (PhonePe hosted page), or a
// reference (mock = done).
async function applyCoins(admin: ReturnType<typeof createAdminClient>, id: string,
  charge: { amount: number; kind: string }, coins: number, mock: boolean) {
  const cash = charge.amount - coins;
  if (!Number.isSafeInteger(coins) || coins < 0 || cash < 0 || (coins && cash && cash < 100))
    return { ok: false as const, error: "Cover the full payment or leave at least ₹1 to pay." };
  if (!coins || (cash && !mock)) return null;
  if (cash && !localMockInstallments()) return { ok: false as const, error: "Mock payments require the local database." };
  const {data, error} = await admin.rpc("travel_checkout", {
    _booking: id, _kind: charge.kind, _coins: coins, _cash: cash, _mock: mock && localMockInstallments()
  });
  if (error || !data) return { ok: false as const, error: "Check your available Travel Coins and booking status before trying again." };
  if (!mock) background(notifySettled(admin,id,charge.kind === "deposit" ? "deposit_paid" : "confirmed"));
  return { ok: true as const, reference: data as string };
}

export async function startPayment(
  bookingId: string,
  payToken?: string,
  mode: "full" | "deposit" = "full",
  coins = 0,
): Promise<Result<{ redirectUrl?: string; reference?: string; razorpay?: CheckoutOrder }>> {
  if (!(await limitByIp("pay-start", 10, 60))) return { ok: false, error: "Too many attempts. Please wait a minute." };
  const supabase = createClient(await cookies());
  const userId = coins ? (await supabase.auth.getUser()).data.user?.id : await payUserId(supabase, payToken);
  if (coins && !userId) return { ok: false, error: "Sign in again to use Travel Coins." };
  if (!userId) return { ok: false, error: "Please verify your email first." };

  const admin = createAdminClient();
  const { data: b } = await admin
    .from("bookings")
    .select("id,user_id,contact_email,grand_total,trek_id")
    .eq("id", bookingId)
    .maybeSingle();
  if (!b || b.user_id !== userId) return { ok: false, error: "Booking not found." };

  // Server-authoritative charge: the client only picks the mode. For a deposit we
  // re-read the trek's deposit config and recompute the slice; resolveCharge falls
  // back to full unless it's a real partial (> 0 and < total).
  let charge: Charge = { amount: b.grand_total, kind: "full" };
  if (mode === "deposit") {
    const { data: trek } = await admin
      .from("treks")
      .select("deposit_type,deposit_value")
      .eq("id", b.trek_id)
      .maybeSingle();
    const cfg: DepositConfig = {
      type: (trek?.deposit_type as DepositConfig["type"]) ?? "none",
      value: Number(trek?.deposit_value ?? 0),
    };
    charge = resolveCharge(b.grand_total, "deposit", cfg);
  }

  const provider = paymentProvider();
  if (coins && charge.kind !== mode) return { ok: false, error: "Payment terms changed. Refresh before paying." };
  const settled = await applyCoins(admin, bookingId, charge, coins, provider === "mock");
  if (settled) return settled;
  const net = { ...charge, coins, amount: charge.amount - coins };
  if (provider === "razorpay") {
    try {
      return { ok: true, razorpay: await startRazorpayCheckout(admin, bookingId, net) };
    } catch (e) {
      console.error("[pay] razorpay start failed:", (e as Error).message);
      const msg = (e as Error).message;
      return { ok: false, error: msg.startsWith("Razorpay") ? "Couldn't start the payment. Please try again." : msg };
    }
  }
  if (provider === "mock") {
    if (mode === "deposit") {
      if (charge.kind !== "deposit") return { ok: false, error: "Deposit terms changed. Refresh before paying." };
      return settleLocalInstallment(admin, bookingId, "deposit", charge.amount);
    }
    const r = await confirmMockAndNotify(admin, bookingId, b.contact_email);
    return r.ok ? { ok: true, reference: r.reference } : r;
  }
  try {
    const { merchantTransactionId, amountPaise } = await createPhonePePayment(admin, bookingId, net);
    const cb = `${REDIRECT_BASE}/api/phonepe/callback?mtx=${merchantTransactionId}`;
    const init = await phonePeInitiate({ merchantTransactionId, amountPaise, userId, redirectUrl: cb, callbackUrl: cb });
    if (!init.ok && coins) await admin.from("payments").update({failure_code:"init_failed"}).eq("merchant_order_id",merchantTransactionId).eq("status","pending");
    if (!init.ok) return { ok: false, error: init.error };
    return { ok: true, redirectUrl: init.redirectUrl };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

async function settleLocalInstallment(
  admin: ReturnType<typeof createAdminClient>, bookingId: string,
  kind: "deposit" | "balance", amount: number,
): Promise<Result<{ reference: string }>> {
  if (!localMockInstallments()) return { ok: false, error: "Mock installments require the local test database." };
  const { data, error } = await admin.rpc("local_mock_installment", {
    _booking: bookingId, _kind: kind, _amount: amount,
  });
  if (error || !data) return { ok: false, error: "Test payment could not be verified. Check your booking before retrying." };
  return { ok: true, reference: data };
}

// ── 4. Mock payment (test mode) -> confirmed. Authorised via the signed-in user.
// PhonePe replaces this with a server-verified webhook flow.
export async function payMockBooking(bookingId: string, payToken?: string): Promise<Result<{ reference: string }>> {
  // Audit H1: the mock path must never confirm a booking once a real gateway is
  // live. startPayment only routes here when PhonePe is disabled, but this is an
  // exported Server Action (directly callable), so it guards itself too.
  if (paymentProvider() !== "mock") return { ok: false, error: "Payment required." };
  const supabase = createClient(await cookies());
  const userId = await payUserId(supabase, payToken);
  if (!userId) return { ok: false, error: "Please verify your email first." };

  const admin = createAdminClient();
  const { data: b } = await admin
    .from("bookings")
    .select("id,user_id,contact_email")
    .eq("id", bookingId)
    .maybeSingle();
  if (!b || b.user_id !== userId) return { ok: false, error: "Booking not found." };
  return confirmMockAndNotify(admin, bookingId, b.contact_email);
}

// Shared tail of the mock pay path. Callers must have already verified the
// user owns bookingId (startPayment / payMockBooking both do).
async function confirmMockAndNotify(
  admin: ReturnType<typeof createAdminClient>,
  bookingId: string,
  contactEmail: string | null,
): Promise<Result<{ reference: string }>> {
  try {
    const confirmed = await confirmMockPayment(admin, bookingId);
    if (contactEmail) {
      background(
        sendBookingConfirmedEmail({
          to: contactEmail,
          reference: confirmed.reference,
          trekTitle: confirmed.trek_title ?? "your trek",
          departureDate: confirmed.departure_date,
          seats: confirmed.adults + confirmed.children,
          total: confirmed.grand_total,
          adults: confirmed.adults,
          children: confirmed.children,
          roomLines: confirmed.room_selection?.lines,
          roomPricing: confirmed.room_selection?.pricing,
          priceAdult: confirmed.price_adult,
          priceChild: confirmed.price_child,
          addonsTotal: confirmed.addons_total, taxAmount: confirmed.tax_amount,
        }),
      );
    }
    return { ok: true, reference: confirmed.reference };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

// ── 4c. Razorpay Checkout success handler. The browser's word is never enough:
// check the signature, then ask Razorpay for the payment and settle only what
// it says was captured, for this booking's order, for the exact amount.
export async function verifyRazorpayPayment(
  bookingId: string,
  payToken: string | undefined,
  resp: { razorpay_order_id?: unknown; razorpay_payment_id?: unknown; razorpay_signature?: unknown },
): Promise<Result<{ reference: string }>> {
  if (!(await limitByIp("pay-verify", 20, 60))) return { ok: false, error: "Too many attempts. Please wait a minute." };
  const orderId = typeof resp?.razorpay_order_id === "string" ? resp.razorpay_order_id : "";
  const paymentId = typeof resp?.razorpay_payment_id === "string" ? resp.razorpay_payment_id : "";
  const signature = typeof resp?.razorpay_signature === "string" ? resp.razorpay_signature : "";
  if (!verifyPaymentSignature(orderId, paymentId, signature)) return { ok: false, error: "Payment could not be verified." };

  const supabase = createClient(await cookies());
  const userId = await payUserId(supabase, payToken);
  if (!userId) return { ok: false, error: "Please sign in again." };
  const admin = createAdminClient();
  const { data: b } = await admin.from("bookings").select("id,user_id").eq("id", bookingId).maybeSingle();
  if (!b || b.user_id !== userId) return { ok: false, error: "Booking not found." };

  try {
    const r = await verifyAndSettleCheckout(admin, bookingId, orderId, paymentId);
    if (r.outcome === "confirmed" || r.outcome === "deposit_paid" || r.outcome === "already_settled")
      return { ok: true, reference: r.reference ?? "" };
    if (r.outcome === "refunded")
      return { ok: false, error: "Your seat hold ended before the payment completed, so we've refunded you in full. Please book again." };
    if (r.outcome === "not_captured")
      return { ok: false, error: "Your payment is still processing. We'll email you as soon as it's confirmed." };
    return { ok: false, error: "Payment could not be verified." };
  } catch (e) {
    console.error("[pay] razorpay verify failed:", (e as Error).message);
    // The webhook will still settle it if the money was captured.
    return { ok: false, error: "We couldn't confirm your payment yet. If money was taken, your booking will be confirmed by email shortly." };
  }
}

// ── 5. Collect the BALANCE on a deposit_paid booking, off-session.
// Auth is lightweight by design — a balance link is opened without a login:
// the caller proves identity with the booking reference AND the contact email.
// The amount is ALWAYS the server-computed balance_due of the locked booking,
// never anything the client sends. Routes to the gateway exactly like startPayment.
export async function startBalancePayment(
  reference: string,
  email: string,
  coins = 0,
): Promise<Result<{ redirectUrl?: string; reference?: string; razorpay?: CheckoutOrder }>> {
  if (!(await limitByIp("pay-balance", 10, 60))) return { ok: false, error: "Too many attempts. Please wait a minute." };
  const parsedEmail = emailSchema.safeParse(email);
  if (!parsedEmail.success || typeof reference !== "string" || !reference)
    return { ok: false, error: "Enter the email on your booking." };

  const admin = createAdminClient();
  const { data: b } = await admin
    .from("bookings")
    .select("id,user_id,status,balance_due,contact_email")
    .eq("reference", reference)
    .maybeSingle();
  // Vague on mismatch so a wrong email can't probe which references exist.
  if (!b || (b.contact_email ?? "").toLowerCase() !== parsedEmail.data.toLowerCase())
    return { ok: false, error: "We couldn't find a balance to pay for that reference and email." };
  if (b.status !== "deposit_paid" || !b.balance_due || b.balance_due <= 0)
    return { ok: false, error: "This balance is already paid or not due." };

  // Server-authoritative amount: the locked booking's balance_due, kind='balance'.
  const charge = { amount: b.balance_due, kind: "balance" as const };
  const provider = paymentProvider();
  if (coins && (!b.user_id || (await createClient(await cookies()).auth.getUser()).data.user?.id !== b.user_id))
    return { ok: false, error: "Sign in to the booking account to use Travel Coins." };
  const settled = await applyCoins(admin, b.id, charge, coins, provider === "mock");
  if (settled) return settled;
  const net = { ...charge, coins, amount: charge.amount - coins };
  if (provider === "razorpay") {
    try {
      return { ok: true, razorpay: await startRazorpayCheckout(admin, b.id, net) };
    } catch (e) {
      const msg = (e as Error).message;
      return { ok: false, error: msg.startsWith("Razorpay") ? "Couldn't start the payment. Please try again." : msg };
    }
  }
  if (provider === "mock") {
    return settleLocalInstallment(admin, b.id, "balance", charge.amount);
  }
  try {
    const { merchantTransactionId, amountPaise } = await createPhonePePayment(admin, b.id, net);
    const cb = `${REDIRECT_BASE}/api/phonepe/callback?mtx=${merchantTransactionId}`;
    const init = await phonePeInitiate({ merchantTransactionId, amountPaise, userId: b.user_id ?? reference, redirectUrl: cb, callbackUrl: cb });
    if (!init.ok && coins) await admin.from("payments").update({failure_code:"init_failed"}).eq("merchant_order_id",merchantTransactionId).eq("status","pending");
    if (!init.ok) return { ok: false, error: init.error };
    return { ok: true, redirectUrl: init.redirectUrl };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

// ── 5b. Razorpay Checkout success handler for a BALANCE payment. Same server-side
// re-verification as verifyRazorpayPayment, but authed off reference+email (no
// session) and settling the deposit_paid booking to confirmed.
export async function verifyBalancePayment(
  reference: string,
  email: string,
  resp: { razorpay_order_id?: unknown; razorpay_payment_id?: unknown; razorpay_signature?: unknown },
): Promise<Result<{ reference: string }>> {
  if (!(await limitByIp("pay-verify", 20, 60))) return { ok: false, error: "Too many attempts. Please wait a minute." };
  const orderId = typeof resp?.razorpay_order_id === "string" ? resp.razorpay_order_id : "";
  const paymentId = typeof resp?.razorpay_payment_id === "string" ? resp.razorpay_payment_id : "";
  const signature = typeof resp?.razorpay_signature === "string" ? resp.razorpay_signature : "";
  if (!verifyPaymentSignature(orderId, paymentId, signature)) return { ok: false, error: "Payment could not be verified." };

  const parsedEmail = emailSchema.safeParse(email);
  if (!parsedEmail.success || !reference) return { ok: false, error: "Payment could not be verified." };
  const admin = createAdminClient();
  const { data: b } = await admin.from("bookings").select("id,contact_email").eq("reference", reference).maybeSingle();
  if (!b || (b.contact_email ?? "").toLowerCase() !== parsedEmail.data.toLowerCase())
    return { ok: false, error: "Payment could not be verified." };

  try {
    const r = await verifyAndSettleCheckout(admin, b.id, orderId, paymentId);
    if (r.outcome === "confirmed" || r.outcome === "already_settled")
      return { ok: true, reference: r.reference ?? reference };
    if (r.outcome === "refunded")
      return { ok: false, error: "This booking could no longer take the payment, so we've refunded you in full." };
    if (r.outcome === "not_captured")
      return { ok: false, error: "Your payment is still processing. We'll email you as soon as it's confirmed." };
    return { ok: false, error: "Payment could not be verified." };
  } catch (e) {
    console.error("[pay] balance verify failed:", (e as Error).message);
    return { ok: false, error: "We couldn't confirm your payment yet. If money was taken, your booking will be confirmed by email shortly." };
  }
}
