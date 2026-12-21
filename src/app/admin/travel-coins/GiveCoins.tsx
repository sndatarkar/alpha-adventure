"use client";

import { useRef, useState } from "react";
import { Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { findRecipient, giveCoins } from "./actions";

type Recipient = NonNullable<Awaited<ReturnType<typeof findRecipient>>["recipient"]>;
const field = "mt-1 block w-full rounded-lg border border-line p-3 text-base font-normal focus:border-primary";

export default function GiveCoins() {
  const modal = useRef<HTMLDialogElement>(null);
  const request = useRef("");
  const [recipient,setRecipient] = useState<Recipient>();
  const [operation,setOperation] = useState<"give"|"deduct">("give");
  const [amount,setAmount] = useState("");
  const deduct = operation === "deduct";
  const maximum = Math.min(1000000000, deduct ? recipient?.available ?? 0 : recipient?.limit ?? 1000000000);
  const points = Math.round(Number(amount)*100);
  const display = (n:number) => (n/100).toLocaleString("en-IN",{maximumFractionDigits:2});
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const [notice,setNotice] = useState("");

  return <>
    <Button size="sm" aria-haspopup="dialog" onClick={()=>{
      setNotice(""); setError(""); setRecipient(undefined);
      modal.current?.querySelector("form")?.reset();
      modal.current?.showModal();
    }}><Plus size={16}/> Give coins</Button>
    {notice && <p className="w-full text-sm text-green-700" role="status">{notice}</p>}
    <dialog ref={modal} aria-labelledby="give-title" onCancel={e=>{if(busy)e.preventDefault()}}
      className="fixed inset-0 m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-2xl bg-white p-5 text-ink shadow-xl backdrop:bg-black/50">
      <div className="mb-4 flex items-center justify-between">
        <h2 className="text-xl font-bold" id="give-title">Manage Travel Coins</h2>
        <button type="button" disabled={busy} aria-label="Close" className="p-2" onClick={()=>modal.current?.close()}><X size={20}/></button>
      </div>
      <form className="grid gap-4 text-sm" onSubmit={async e=>{
        e.preventDefault();
        if(busy) return;
        const form=new FormData(e.currentTarget);
        setBusy(true); setError("");
        try {
          if(!recipient){
            const result=await findRecipient(String(form.get("lookup")));
            if(!result.recipient) return setError(result.error);
            request.current=crypto.randomUUID();
            setOperation("give");
            setAmount("");
            setRecipient(result.recipient);
            return;
          }
          if(points <= 0 || points > maximum) return setError("Enter an amount within the available limit.");
          const message=await giveCoins(recipient.id,recipient.booking,request.current,form);
          if(message) return setError(message);
          setNotice(`${deduct ? "Deducted" : "Issued"} ${display(points)} coins ${deduct ? "from" : "to"} ${recipient.email || recipient.mobile}.`);
          modal.current?.close();
        } catch {
          setError("Could not confirm the request. Check issued coins before retrying.");
        } finally {setBusy(false);}
      }}>
        <label className="min-w-0 font-medium">Mobile number, email or cancelled booking ID
          <input required readOnly={!!recipient || busy} name="lookup" className={field} maxLength={254}/>
        </label>
        {recipient && <>
          <div className="break-all rounded-lg bg-slate-50 p-3">
            <strong>{recipient.name} · {recipient.email || recipient.mobile}</strong>
            {recipient.trek && <p>{recipient.trek}</p>}
            <p className="mt-2 font-semibold">Available coins · {display(recipient.available)}</p>
            {recipient.email && recipient.mobile && <p>{recipient.mobile}</p>}
            <button type="button" className="mt-2 block text-primary" disabled={busy}
              onClick={()=>{setRecipient(undefined);setError("")}}>Change customer</button>
          </div>
          <div className="grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1" role="group" aria-label="Operation">
            {(["give","deduct"] as const).map(key=><button key={key} type="button" disabled={busy}
              aria-pressed={operation===key} onClick={()=>{setOperation(key);setError("");}}
              className={`rounded-lg px-3 py-2 font-semibold ${operation===key ? "bg-white text-ink shadow-sm" : "text-gray-500"}`}>
              {key==="give" ? "Give" : "Deduct"}
            </button>)}
          </div>
          <input type="hidden" name="operation" value={operation}/>
          {recipient.booking && <p className="text-xs text-gray-600">{deduct
            ? "Deducting affects the wallet only. The booking credit stays recorded."
            : recipient.credited ? "This booking has already received a credit."
            : "Maximum cancellation credit · "+display(maximum)+" coins"}</p>}
          <label className="min-w-0 font-medium">{deduct ? "Coins to deduct" : "Coins to give"}
            <input required type="number" inputMode="decimal" min="0.01" max={maximum/100} step="0.01" name="coins"
              placeholder="Enter amount" value={amount} onChange={e=>setAmount(e.target.value)} disabled={busy || !maximum} className={field}/>
          </label>
          <p aria-live="polite" className="text-sm font-semibold">
            {points>maximum ? (deduct ? "Insufficient available coins." : "Amount exceeds the credit limit.")
              : !maximum && deduct ? "No coins available to deduct."
              : "Balance after adjustment · "+display(recipient.available+(deduct?-1:1)*Math.max(points,0))}
          </p>
          <label className="min-w-0 font-medium">Reason visible to customer
            <input required name="reason" maxLength={240} className={field}/>
          </label>
        </>}
        {error && <p role="alert" className="text-red-700">{error}</p>}
        <Button variant={recipient && deduct ? "danger" : "primary"} disabled={busy || (!!recipient && (!points || points<0 || points>maximum))} type="submit">
          {busy ? "Please wait…" : !recipient ? "Find customer" : deduct ? "Deduct coins" : "Give coins"}
        </Button>
      </form>
    </dialog>
  </>;
}
