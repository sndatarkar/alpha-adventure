import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { createClient } from "@/utils/supabase/server";
import { istToday } from "@/lib/date";
import { readTripCost, type StoredTripCost } from "@/lib/tripCost";
import BookingFlow from "./BookingFlow";
import { parseNotice } from "@/domain/booking/paymentNotice";
import { paymentProvider, localMockInstallments } from "@/lib/payment/provider";
import { razorpayKeyId } from "@/lib/payment/razorpay";

export const dynamic = "force-dynamic";

export async function generateMetadata(props: { params: Promise<{ slug: string }> }) {
  const params = await props.params;
  return { title: `Book — ${params.slug}` };
}

export default async function BookPage(props: { params: Promise<{ slug: string }>; searchParams: Promise<{ payment?: string }> }) {
  const params = await props.params;
  const { payment } = await props.searchParams; // set by the PhonePe callback on a closed/failed payment
  const supabase = createClient(await cookies());

  const { data: trek } = await supabase
    .from("treks")
    .select("id,slug,title,summary,location,state,base_price,child_price,boarding_disclaimer,deposit_type,deposit_value,balance_due_offset_days,status,deleted_at")
    .eq("slug", params.slug)
    .maybeSingle();
  if (!trek || trek.status !== "published" || trek.deleted_at) notFound();

  // All independent of each other (departures/addons only need trek.id) - fetch in parallel.
  const [{ data: departures }, { data: addons }, { data: { user } }, { data: teamMembers }, { data: boardingLocations }, { data: tripPricing }] = await Promise.all([
    supabase
      .from("trek_departures")
      .select("id,start_date,end_date,capacity,booked_seats,price_override,status")
      .eq("trek_id", trek.id)
      .neq("status", "cancelled")
      .gte("start_date", istToday())
      .order("start_date", { ascending: true }),
    supabase
      .from("trek_addons")
      .select("id,name,price")
      .eq("trek_id", trek.id)
      .eq("active", true)
      .order("position", { ascending: true }),
    supabase.auth.getUser(),
    supabase.from("team_members").select("id,name").eq("active", true).order("position", { ascending: true }),
    supabase.from("trek_boarding_locations").select("id,name,subtext,price,is_default").eq("trek_id", trek.id).order("position", { ascending: true }),
    supabase.from("treks").select("trip_cost").eq("id", trek.id).maybeSingle(),
  ]);
  const tripCost = readTripCost(tripPricing?.trip_cost as StoredTripCost | null);

  return (
    <BookingFlow
      trek={{
        id: trek.id,
        slug: trek.slug,
        title: trek.title,
        summary: trek.summary,
        base_price: trek.base_price,
        child_price: trek.child_price ?? null,
        place: trek.location || trek.state || "India",
        deposit_type: (trek.deposit_type ?? "none") as "none" | "percent" | "flat",
        deposit_value: Number(trek.deposit_value ?? 0),
        balance_due_offset_days: Number(trek.balance_due_offset_days ?? 2),
      }}
      departures={departures ?? []}
      addons={addons ?? []}
      tripCost={tripCost}
      payMode={payModeNow()}
      user={user?.email ? { email: user.email } : null}
      teamMembers={teamMembers ?? []}
      boardingLocations={boardingLocations ?? []}
      boardingDisclaimer={trek.boarding_disclaimer ?? null}
      paymentNotice={parseNotice(payment)}
    />
  );
}

// What the pay step tells the customer. Test mode = mock, or Razorpay test keys.
function payModeNow() {
  const provider = paymentProvider();
  return { provider, mockInstallments: localMockInstallments(), testMode: provider === "mock" || (provider === "razorpay" && razorpayKeyId().startsWith("rzp_test_")) };
}
