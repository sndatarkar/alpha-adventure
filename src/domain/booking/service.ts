import type { SupabaseClient } from "@supabase/supabase-js";
import type { RoomLine, RoomPricing } from "@/lib/tripCost";
import { istToday } from "@/lib/date";
import { createDraftSchema } from "./schema";

// Booking core — pure of Next/cookies so it is reusable by server actions AND
// integration tests. Takes an admin (service-role) client. Throws on failure;
// callers translate to their own result shape.
//
// NOTE: the mock payment path exists so the guest -> account -> payment ->
// confirmed cycle is testable end-to-end now. Real PhonePe implements the same
// PaymentGateway seam (src/lib/payment/gateway.ts) in the payment phase.

type Admin = SupabaseClient;

export type DraftResult = { bookingId: string; draftToken: string; total: number };

export async function createDraftBooking(admin: Admin, raw: unknown): Promise<DraftResult> {
  const input = createDraftSchema.parse(raw);

  const { data: trek } = await admin
    .from("treks")
    .select("id,title,base_price,status,deleted_at")
    .eq("id", input.trek_id)
    .maybeSingle();
  if (!trek || trek.status !== "published" || trek.deleted_at) throw new Error("Trek is not bookable.");

  const { data: dep } = await admin
    .from("trek_departures")
    .select("id,trek_id,start_date,status,capacity,booked_seats")
    .eq("id", input.departure_id)
    .maybeSingle();
  // IST "today" (business tz) — reject client-tampered past/unlisted departures.
  // price_booking enforces the same gate in SQL; this gives a clean early error.
  const todayIST = istToday();
  if (
    !dep ||
    dep.trek_id !== input.trek_id ||
    dep.status === "cancelled" ||
    !dep.start_date ||
    dep.start_date < todayIST
  )
    throw new Error("Departure is not bookable.");

  const seats = input.adults + input.children;
  if (dep.booked_seats + seats > dep.capacity) throw new Error("Not enough seats left.");

  // Client-supplied id: must be one of THIS trek's own boarding locations (rejects
  // tampered / foreign ids early). price_booking re-checks and prices it from the
  // catalog — the client never supplies a boarding price.
  const boardingId = input.boarding_location_id ?? null;
  if (boardingId) {
    const { data: bl } = await admin
      .from("trek_boarding_locations")
      .select("id")
      .eq("id", boardingId)
      .eq("trek_id", input.trek_id)
      .maybeSingle();
    if (!bl) throw new Error("Invalid boarding location.");
  }

  const { data: priced, error: priceErr } = await admin.rpc("price_booking", {
    _trek_id: input.trek_id,
    _departure_id: input.departure_id,
    _adults: input.adults,
    _children: input.children,
    _addons: input.addons,
    _boarding_id: boardingId,
    _room_selection: input.room_selection ?? null, // always sent: the 6-argument overload has no GST
  });
  if (priceErr || !priced) throw new Error(`Pricing failed: ${priceErr?.message ?? "unknown"}`);
  const p = priced as Record<string, number> & { boarding_name?: string | null; room_lines?: RoomLine[]; room_pricing?: RoomPricing };

  // Client-supplied id: store only if it names an ACTIVE team member (rejects
  // tampered / inactive / foreign ids), else null.
  let accountManagerId: string | null = null;
  if (input.account_manager_id) {
    const { data: mgr } = await admin
      .from("team_members")
      .select("id")
      .eq("id", input.account_manager_id)
      .eq("active", true)
      .maybeSingle();
    accountManagerId = mgr?.id ?? null;
  }

  const draftToken = crypto.randomUUID();
  const { data: booking, error: insErr } = await admin
    .from("bookings")
    .insert({
      user_id: null,
      draft_token: draftToken,
      trek_id: input.trek_id,
      departure_id: input.departure_id,
      status: "draft",
      adults: input.adults,
      children: input.children,
      contact_name: input.contact_name,
      contact_phone: input.contact_phone,
      account_manager_id: accountManagerId,
      currency: "INR",
      price_adult: p.price_adult,
      price_child: p.price_child,
      addons_total: p.addons_total,
      ...(input.room_selection && { room_selection: { ...input.room_selection, lines: p.room_lines, pricing: p.room_pricing } }),
      boarding_location_id: boardingId,
      boarding_name: p.boarding_name ?? null,
      boarding_total: p.boarding_total ?? 0,
      subtotal: p.subtotal,
      tax_amount: p.tax_amount ?? 0,
      grand_total: p.grand_total,
      trek_title: trek.title,
      departure_date: dep.start_date,
      // Drafts self-expire so the cleanup cron (expire_stale_bookings) can prune
      // abandoned ones; finalize resets this to a 30-min payment hold.
      expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    })
    .select("id")
    .single();
  if (insErr || !booking) throw new Error(`Could not create draft: ${insErr?.message ?? "unknown"}`);

  if (input.travellers.length) {
    await admin
      .from("booking_travellers")
      .insert(input.travellers.map((t, i) => ({ booking_id: booking.id, ...t, position: i })));
  }
  if (input.addons.length) {
    const { data: cat } = await admin
      .from("trek_addons")
      .select("id,name,price,active")
      .eq("trek_id", input.trek_id)
      .in("id", input.addons.map((a) => a.addon_id));
    const rows = input.addons
      .map((a) => {
        const row = (cat ?? []).find((c) => c.id === a.addon_id && c.active);
        return row
          ? { booking_id: booking.id, addon_id: a.addon_id, name: row.name, unit_price: row.price, quantity: a.quantity, line_total: row.price * a.quantity }
          : null;
      })
      .filter(Boolean) as Record<string, unknown>[];
    if (rows.length) await admin.from("booking_addons").insert(rows);
  }

  return { bookingId: booking.id, draftToken, total: p.grand_total };
}

export type BookingRow = {
  id: string;
  reference: string;
  status: string;
  grand_total: number;
  amount_paid: number;
  trek_title: string | null;
  departure_date: string | null;
  adults: number;
  children: number;
  // Present when the row comes from a full-row RPC (finalize/confirm); used for
  // the itemized receipt email. Optional because the col-subset selects omit them.
  room_selection?: { lines?: RoomLine[]; pricing?: RoomPricing } | null;
  price_adult?: number;
  price_child?: number;
  addons_total?: number;
  tax_amount?: number;
};

// After OTP verify: attach the draft to the account + reserve seats (pending_payment).
export async function linkAndFinalize(
  admin: Admin,
  bookingId: string,
  draftToken: string,
  userId: string,
): Promise<BookingRow> {
  const { error: linkErr } = await admin.rpc("link_booking_to_user", {
    _booking_id: bookingId,
    _draft_token: draftToken,
    _user_id: userId,
  });
  if (linkErr) throw new Error(`Link failed: ${linkErr.message}`);

  const { data: finalized, error: finErr } = await admin.rpc("finalize_booking", {
    _booking_id: bookingId,
    _expected_total: null,
  });
  if (finErr) throw new Error(`Finalize failed: ${finErr.message}`);
  return finalized as BookingRow;
}

// Mock payment: records a successful payment + moves pending_payment -> confirmed
// atomically in ONE transaction (confirm_mock_payment RPC, migration 0019). The
// row lock makes it idempotent, so a double-click can't double-pay. PhonePe
// replaces this with a server-verified webhook flow.
export async function confirmMockPayment(admin: Admin, bookingId: string): Promise<BookingRow> {
  const { data, error } = await admin.rpc("confirm_mock_payment", { _booking_id: bookingId });
  if (error) {
    if (/booking not found/i.test(error.message)) throw new Error("Booking not found.");
    throw new Error(`Confirm failed: ${error.message}`);
  }
  if (!data) throw new Error("Booking not found.");
  return data as BookingRow;
}

const BOOKING_COLS = "id,reference,status,grand_total,amount_paid,trek_title,departure_date,adults,children";

// The slice of the booking to charge. Defaults to the full grand_total so
// existing callers are unchanged; the deposit path passes { amount, kind }.
export type ChargeInput = { coins?: number; amount?: number; kind?: "full" | "deposit" | "balance" };

// PhonePe: create the pending payment row + return the merchant txn id to
// initiate against. Booking must be pending_payment. The booking stays
// pending_payment during the charge; settle_gateway_payment moves it on.
export async function createPhonePePayment(admin: Admin, bookingId: string, charge: ChargeInput = {}): Promise<{ merchantTransactionId: string; amountPaise: number }> {
  const { data: b } = await admin.from("bookings").select("id,status,grand_total").eq("id", bookingId).maybeSingle();
  if (!b) throw new Error("Booking not found.");
  const kind = charge.kind ?? "full";
  // A balance slice is collected from a deposit_paid booking (off-session link);
  // full/deposit are collected during the pending_payment hold.
  const payableStatus = kind === "balance" ? "deposit_paid" : "pending_payment";
  if (b.status !== payableStatus) throw new Error(`Booking not payable (is ${b.status}).`);

  const amount = charge.amount ?? b.grand_total;
  if (!amount || amount < 100) throw new Error("Invalid payment amount.");

  const mtx = `AA${Date.now().toString(36)}${bookingId.replace(/-/g, "").slice(0, 12)}`.slice(0, 38);
  const { error } = await admin.from("payments").insert({
    booking_id: bookingId,
    provider: "phonepe",
    merchant_order_id: mtx,
    amount,
    currency: "INR",
    status: "pending",
    idempotency_key: mtx,
    kind,
    coin_paise: charge.coins ?? 0,
  });
  if (error) throw new Error(`Payment insert failed: ${error.message}`);
  return { merchantTransactionId: mtx, amountPaise: amount };
}

// PhonePe: after a server-verified success, settle through the same locked,
// idempotent DB function as Razorpay (settle_gateway_payment, 0026), so a
// redirect and a server callback arriving together can't both confirm.
// Returns the booking plus the settle outcome (callers send emails only on the first
// "confirmed"/"deposit_paid"), or null when the payment was NOT applied.
export type PhonePeSettle = BookingRow & { outcome: "confirmed" | "deposit_paid" | "already_settled" };
export async function confirmPhonePePayment(admin: Admin, merchantTransactionId: string, providerTxnId: string | null, paidAmount?: number | null): Promise<PhonePeSettle | null> {
  const { data: pay } = await admin.from("payments").select("amount").eq("merchant_order_id", merchantTransactionId).maybeSingle();
  if (!pay) return null;
  const { data, error } = await admin.rpc("settle_gateway_payment", {
    _order_id: merchantTransactionId,
    _txn_id: providerTxnId ?? merchantTransactionId,
    _amount: paidAmount ?? (pay as { amount: number }).amount,
    _method: "phonepe",
    _raw: { provider: "phonepe", providerTxnId, paidAmount: paidAmount ?? null },
  });
  if (error) { console.error("[phonepe] settle failed:", error.message); return null; }
  const res = data as { outcome: string; booking_id?: string };
  // deposit_paid is a successful settle too (part-paid, seats held) — not a refund case.
  if (res.outcome !== "confirmed" && res.outcome !== "deposit_paid" && res.outcome !== "already_settled") {
    // amount_mismatch / refund_required: money needs a manual PhonePe refund.
    console.error(`[phonepe] ${merchantTransactionId} not confirmed: ${res.outcome} — refund manually.`);
    return null;
  }
  // already_settled also covers a payment the guard already rejected (amount_mismatch
  // = status 'failed'); a replayed callback must NOT read as success for those.
  if (res.outcome === "already_settled") {
    const { data: done } = await admin.from("payments").select("status").eq("merchant_order_id", merchantTransactionId).maybeSingle();
    if (done?.status !== "success") return null;
  }
  const { data: b } = await admin.from("bookings").select(BOOKING_COLS).eq("id", res.booking_id!).single();
  return b ? { ...(b as BookingRow), outcome: res.outcome as PhonePeSettle["outcome"] } : null;
}
