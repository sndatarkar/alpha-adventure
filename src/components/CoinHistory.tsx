"use client";

import { useState } from "react";
import { ArrowDownLeft, ArrowUpRight, ChevronRight, Search, SlidersHorizontal } from "lucide-react";

type Entry = {
  id: string; amount: number; action: string; date: string; actor: string | null;
  reference: string; trek: string; note: string;
};

const names: Record<string,string> = {
  spent: "Booking payment", restored: "Coins returned", cancellation: "Cancellation credit",
  credit: "Manual credit", debit: "Manual deduction",
};
const options = ["All", "Credits", "Debits"];
const month = new Intl.DateTimeFormat("en-IN", {month:"short", year:"numeric", timeZone:"Asia/Kolkata"});
const day = new Intl.DateTimeFormat("en-IN", {day:"2-digit", month:"short", timeZone:"Asia/Kolkata"});
const signed = (amount:number) => (amount/100).toLocaleString("en-IN", {signDisplay:"exceptZero", maximumFractionDigits:2});

export default function CoinHistory({entries, admin}:{entries:Entry[]; admin:boolean}) {
  const [search,setSearch] = useState("");
  const [filter,setFilter] = useState("All");
  const [filtersOpen,setFiltersOpen] = useState(false);
  const groups = new Map<string, Entry[]>();
  const term = search.trim().toLowerCase();
  for (const entry of entries) {
    if ((filter==="Credits" && entry.amount<0) || (filter==="Debits" && entry.amount>0)) continue;
    if (term && ![entry.reference,entry.trek,entry.note,names[entry.action],entry.actor,signed(entry.amount),entry.amount/100]
      .join(" ").toLowerCase().includes(term)) continue;
    const key = month.format(new Date(entry.date));
    if (!groups.has(key)) groups.set(key,[]);
    groups.get(key)!.push(entry);
  }

  return <section aria-label="Travel Coin history" className={admin ? "min-w-0 xl:col-start-1 xl:row-start-1 xl:row-span-2 rounded-2xl border border-line bg-white p-4 text-ink shadow-soft sm:p-6" : "mx-4 mt-4 border-t border-line py-4 sm:mx-6 sm:py-5"}>
    {admin && <div className="mb-4 flex items-center gap-3 rounded-full border border-line bg-slate-50 px-4 py-1 focus-within:ring-2 focus-within:ring-orange-400">
      <Search size={20} className="shrink-0 text-gray-600"/>
      <input type="search" aria-label="Search transactions" placeholder="Search" value={search}
        onChange={e=>setSearch(e.target.value)} className="min-w-0 flex-1 bg-transparent py-2 text-base text-ink outline-none placeholder:text-gray-400"/>
      <button aria-label="Filter transactions" aria-expanded={filtersOpen} onClick={()=>setFiltersOpen(!filtersOpen)}
        className="flex h-10 items-center pl-1 hover:text-primary">
        <SlidersHorizontal size={21} className={filter==="All"?"text-gray-600":"text-primary"}/>
      </button>
    </div>}
    {(!admin || filtersOpen || filter!=="All") && <div className="mb-3 flex flex-wrap gap-2">
      {options.map(option=><button key={option} aria-pressed={filter===option} onClick={()=>setFilter(option)}
        className={`rounded-full px-3 py-2 text-xs font-medium ${filter===option?"bg-primary text-white":"bg-slate-100 text-gray-700"}`}>{option}</button>)}
    </div>}
    {!groups.size && <p className="py-6 text-center text-sm text-gray-500">{entries.length?"No matching transactions.":"No transactions yet."}</p>}
    {[...groups].map(([label,rows])=>{
      const total=rows.reduce((sum,row)=>sum+row.amount,0);
      return <details open key={label} className="group/month">
        <summary className="flex cursor-pointer list-none items-center gap-2 py-4 text-sm [&::-webkit-details-marker]:hidden">
          <span className="mr-auto text-xs font-medium uppercase tracking-[.16em] text-gray-600">{label}</span>
          <span className={total>0?"text-green-700":"text-gray-700"}>{signed(total)}</span>
          <ChevronRight size={17} className="text-gray-500 group-open/month:rotate-90"/>
        </summary>
        {rows.map(row=>{
          const credit=row.amount>0;
          const Icon=credit?ArrowDownLeft:ArrowUpRight;
          const date=new Date(row.date);
          return <details key={row.id} className="border-b border-line last:border-0">
            <summary className="flex cursor-pointer list-none items-center gap-2 py-4 sm:gap-4 [&::-webkit-details-marker]:hidden">
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-slate-100 sm:h-11 sm:w-11"><Icon size={21}/></span>
              <span className="min-w-0 flex-1">
                <span className="block text-xs text-gray-600">{names[row.action]}</span>
                <span className="my-1 block truncate text-sm font-medium sm:text-base">{row.trek || row.note || row.reference}</span>
                <span className="block text-xs text-gray-500">{day.format(date)}</span>
              </span>
              <span className="text-right text-xs tabular-nums sm:text-base">
                <b className={credit?"text-green-700":"text-ink"}>{signed(row.amount)}</b>
                <span className="mt-1 block text-xs text-gray-500">Coins</span>
              </span>
            </summary>
            <div className="mb-4 space-y-1 break-words rounded-xl bg-slate-100 p-3 text-xs leading-5 text-gray-600">
              {row.trek && <p>{row.trek}</p>}
              {row.reference && <p>Booking {row.reference}</p>}
              <p>{row.note}</p>
              <p>{date.toLocaleString("en-IN",{timeZone:"Asia/Kolkata"})} IST</p>
              {row.actor && <p className="break-all">Admin {row.actor}</p>}
            </div>
          </details>;
        })}
      </details>;
    })}
    {entries.length===100 && <p className="mt-3 text-xs text-gray-500">Showing the latest 100 transactions before filtering.</p>}
  </section>;
}
