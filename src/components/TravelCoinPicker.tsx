"use client";

import { Info } from "lucide-react";
import TravelCoinHelp from "./TravelCoinHelp";

export const coinText = (paise: number) => (paise / 100).toLocaleString("en-IN", {maximumFractionDigits: 2});

export function redeemableCoins(balance: number, amount: number) {
  // Leave at least ₹1 for the gateway unless the wallet covers everything.
  return balance >= amount ? amount : Math.min(balance, Math.max(0, amount - 100));
}

export default function TravelCoinPicker({balance, amount, coins, change, disabled}: {
  balance: number; amount: number; coins: number; change: (checked:boolean)=>void; disabled:boolean
}) {
  const max = redeemableCoins(balance, amount);
  if (max <= 0) return null;
  const hint = max < balance && max < amount ? "At least ₹1 must be paid online."
    : max < balance ? "Unused coins stay in your wallet."
    : max < amount ? "Pay the remaining amount online."
    : "Your coins cover this payment.";

  return <fieldset disabled={disabled} aria-label="Travel Coins"
    className="my-4 min-w-0 rounded-lg border border-gray-300 bg-white p-3 text-left text-sm text-ink sm:p-4">
    <div className="mb-2 flex flex-wrap items-center justify-between gap-2 border-b border-gray-200 pb-2">
      <span className="font-bold">Your available balance</span>
      <TravelCoinHelp/>
    </div>
    <label className={`flex items-start gap-2.5 rounded-md border px-3 py-2.5 ${coins
      ? "border-orange-300 bg-orange-50" : "border-transparent hover:bg-slate-50"}
      cursor-pointer`}>
      <input id="travel-coins" type="checkbox" checked={coins > 0}
        onChange={e=>change(e.target.checked)} aria-describedby="coin-hint"
        className="mt-0.5 h-4 w-4 shrink-0 accent-primary"/>
      <span className="min-w-0">
        <span>Use Travel Coins <strong>· ₹{coinText(balance)} available</strong></span>
        <span id="coin-hint" className="mt-1 flex items-start gap-1.5 text-xs leading-5 text-gray-600">
          <Info size={15} className="mt-0.5 shrink-0 text-blue-600" aria-hidden="true"/>{hint}
        </span>
      </span>
    </label>
    <div aria-live="polite">
      {coins > 0 && <div className="mt-3 space-y-1 border-t border-gray-200 pt-3 tabular-nums">
        <div className="flex justify-between gap-2 text-green-700"><span>Coins applied</span><b>−₹{coinText(coins)}</b></div>
        <div className="flex justify-between gap-2 font-semibold"><span>Pay now</span><span>₹{coinText(amount-coins)}</span></div>
      </div>}
    </div>
  </fieldset>;
}
