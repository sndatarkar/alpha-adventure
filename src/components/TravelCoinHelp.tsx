"use client";

import { useRef } from "react";
import { CircleHelp, X } from "lucide-react";
import { Button } from "@/components/ui/button";

export default function TravelCoinHelp() {
  const dialog = useRef<HTMLDialogElement>(null);

  return <>
    <button type="button" aria-haspopup="dialog" onClick={() => dialog.current?.showModal()}
      className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-orange-200 bg-orange-50 px-3 py-2 text-xs font-semibold text-orange-800 hover:bg-orange-100">
      <CircleHelp size={15} aria-hidden="true"/> How to use
    </button>
    <dialog ref={dialog} aria-labelledby="coin-help-title"
      className="fixed inset-0 m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-2xl bg-white p-0 text-ink shadow-xl backdrop:bg-black/50"
      onClick={event => { if (event.target === event.currentTarget) dialog.current?.close(); }}>
      <div className="p-5 sm:p-6">
        <div className="flex items-start justify-between gap-2">
          <h2 id="coin-help-title" className="text-xl font-bold">How to use Travel Coins</h2>
          <button type="button" aria-label="Close instructions" onClick={() => dialog.current?.close()}
            className="rounded-full p-2 hover:bg-slate-100"><X size={18}/></button>
        </div>
        <p className="mb-5 text-sm font-medium text-orange-800">1 coin = ₹1 · Never expires</p>
        <ol className="list-decimal space-y-3 pl-5 text-sm leading-6 marker:font-bold marker:text-orange-700">
          <li>Sign in with this account and choose a trek and departure date.</li>
          <li>Complete your traveller details and extras. At <strong>Pay</strong>, choose the full amount or an advance if available.</li>
          <li>Check <strong>Use Travel Coins</strong> to apply the maximum you can use for this payment. Any unused coins stay in your wallet.</li>
          <li>Review the reduced amount and pay the difference. If coins cover it all, select <strong>Confirm with Travel Coins</strong>.</li>
        </ol>
        <p className="my-5 rounded-xl bg-slate-50 p-3 text-sm">Already paid an advance? Open <strong>My Bookings</strong> and select <strong>Pay balance</strong> to use coins on the remaining amount.</p>
        <Button type="button" className="w-full" onClick={() => dialog.current?.close()}>Got it</Button>
      </div>
    </dialog>
  </>;
}
