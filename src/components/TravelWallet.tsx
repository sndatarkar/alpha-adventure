import TravelCoinHelp from "./TravelCoinHelp";
import CoinHistory from "./CoinHistory";
import { createAdminClient } from "@/utils/supabase/admin";

export const formatCoins = (n:number) => (n/100).toLocaleString("en-IN",{maximumFractionDigits:2});

export default async function TravelWallet({owner, audit=false}:{owner:string; audit?:boolean}) {
  const db=createAdminClient();
  const [balance,history]=await Promise.all([
    db.rpc("travel_available",{_user:owner}),
    db.from("points_ledger").select("id,points,travel_action,note,created_at,actor_id,bookings(reference,trek_title)")
      .eq("user_id",owner).not("travel_action","is",null).order("created_at",{ascending:false}).limit(100)
  ]);
  if(balance.error || history.error) return <p role="alert">Travel Coins are temporarily unavailable.</p>;
  return <>
  <section className={audit ? "min-w-0 rounded-2xl border border-line bg-white p-5 text-ink shadow-soft xl:col-start-2 xl:row-start-1" : "px-4 pt-4 sm:px-6 sm:pt-6"}>
    <div className="flex items-center justify-between gap-2">
      <h2 className="font-semibold">Available Travel Coins</h2>
      {!audit && <TravelCoinHelp/>}
    </div>
    <strong className="my-2 block text-3xl text-orange-700">{formatCoins(balance.data)}</strong>
    <p className="text-sm">1 coin = ₹1 · Never expires</p>
    {audit && <p className="mt-2 text-sm">Pending payments can reserve coins for up to 30 minutes.</p>}
  </section>
  <CoinHistory admin={audit} entries={history.data.map(row=>{
    const booking=Array.isArray(row.bookings)?row.bookings[0]:row.bookings;
    return {
      id:row.id, amount:row.points, action:row.travel_action, note:row.note??"",
      date:row.created_at, actor:audit ? row.actor_id : null, reference:booking?.reference??"", trek:booking?.trek_title??""
    };
  })}/>
  </>;
}
