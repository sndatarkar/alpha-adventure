import type { SupabaseClient } from "@supabase/supabase-js";
import { sendBookingConfirmedEmail, sendDepositReceivedEmail } from "@/lib/email";
// Same emails the Razorpay path sends (razorpayPayment.settleRazorpayPayment):
// confirmed on 'confirmed', deposit-received on 'deposit_paid'. Non-blocking.
export async function notifySettled(admin: SupabaseClient, bookingId: string, outcome: "confirmed" | "deposit_paid") {
  const { data: b } = await admin
    .from("bookings")
    .select("reference,trek_title,departure_date,adults,children,price_adult,price_child,room_selection,addons_total,tax_amount,boarding_total,grand_total,balance_due,balance_due_date,contact_email")
    .eq("id", bookingId)
    .single();
  if (!b?.contact_email) return;
  const base = {
    to: b.contact_email, reference: b.reference, trekTitle: b.trek_title ?? "your trek",
    departureDate: b.departure_date, seats: (b.adults ?? 0) + (b.children ?? 0), total: b.grand_total,
  };
  if (outcome === "deposit_paid")
    await sendDepositReceivedEmail({ ...base, balanceDue: b.balance_due, balanceDueDate: b.balance_due_date, boardingTotal: b.boarding_total });
  else
    await sendBookingConfirmedEmail({ ...base, adults: b.adults, children: b.children, roomLines: b.room_selection?.lines, roomPricing: b.room_selection?.pricing, priceAdult: b.price_adult, priceChild: b.price_child, addonsTotal: b.addons_total, taxAmount: b.tax_amount });
}
