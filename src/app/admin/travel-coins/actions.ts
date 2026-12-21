"use server";

import { coinAdmin } from "./access";
import { revalidatePath } from "next/cache";

export async function findRecipient(value:string) {
  const {admin} = await coinAdmin();
  const key = value.trim();
  let query = admin.from("travel_coin_summary").select("id,email,mobile,available,customer");
  let booking: string | null = null;
  let trek = "";
  let credited = false;
  let limit: number | null = null;
  if (/^AA-/i.test(key)) {
    const {data} = await admin.from("bookings").select("id,user_id,status,trek_title,amount_paid,points_redeemed,points_ledger(travel_action),payments(amount,status,refunds(status))")
      .eq("reference",key.toUpperCase()).maybeSingle();
    if (!data?.user_id || data.status !== "cancelled") return {error:"Enter a cancelled booking reference."} as const;
    credited = data.points_ledger.some(p=>p.travel_action==="cancellation");
    trek = data.trek_title ?? "";
    const cash = data.payments.reduce((sum,p)=>sum+(p.status==="success" && p.refunds.every(r=>r.status==="failed") ? p.amount : 0),0);
    limit = credited ? 0 : Math.max(0,Math.min(cash,data.amount_paid-data.points_redeemed));
    booking = data.id;
    query = query.eq("id",data.user_id);
  } else if (key.includes("@")) {
    query = query.eq("email",key.toLowerCase());
  } else {
    const digits = key.replace(/[ +()-]/g,"");
    if (!/^\d{7,15}$/.test(digits)) return {error:"Enter an email, mobile number or cancelled booking ID."} as const;
    query = query.in("mobile",[key,digits,"+"+digits,...(digits.length===10?["+91"+digits,"91"+digits]:[])]);
  }
  const {data,error} = await query.limit(2);
  if (error || !data?.length) return {error:"No matching account found. Check the details and try again."} as const;
  if (data.length!==1) return {error:"Multiple accounts match. Use the customer’s email."} as const;
  return {recipient:{id:String(data[0].id),email:String(data[0].email||""),mobile:String(data[0].mobile||""),name:String(data[0].customer||""),available:Number(data[0].available),booking,trek,credited,limit}} as const;
}

export async function giveCoins(owner:string, booking:string|null, request:string, form:FormData) {
  const {admin,user}=await coinAdmin();
  const amount=String(form.get("coins"));
  if(!/^\d{1,8}(\.\d{1,2})?$/.test(amount) || Number(amount)<=0) return "Enter a positive amount with up to two decimals.";
  const operation = form.get("operation");
  if (operation !== "give" && operation !== "deduct") return "Choose Give or Deduct.";
  if (booking) {
    const {data} = await admin.from("bookings").select("id").eq("id",booking).eq("user_id",owner).eq("status","cancelled").maybeSingle();
    if (!data) return "Booking does not match this customer.";
  }
  const {error}=await admin.rpc("travel_adjust",{
    _actor:user.id,_user:owner,_booking:operation==="give" ? booking : null,_request:request,
    _points:Math.round(Number(amount)*100)*(operation==="give"?1:-1),_reason:String(form.get("reason")??"").trim()
  });
  if(error) return error.code==="23505"?"Already processed. Check issued coins before retrying.":
    error.code==="P0001"?error.message:"Unable to save. Check issued coins before retrying.";
  revalidatePath("/admin/travel-coins");
  revalidatePath("/user-dashboard");
  return null;
}
