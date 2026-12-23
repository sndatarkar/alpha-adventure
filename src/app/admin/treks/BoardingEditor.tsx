"use client";

import { Plus, Trash2 } from "lucide-react";
import { MAX_BOARDING } from "./boarding";

// Inner content of the "Boarding locations" card, shared by TrekEditForm and NewTrekForm
// (each wraps it in its own SectionCard). Rows: name / subtext / price (₹ per traveller).
export type BoardingRow = { id?: string; name: string; subtext: string; price: string; is_default?: boolean };

const inp = "w-full rounded-[10px] border border-line bg-slate-50 px-3.5 py-2.5 text-sm outline-none transition focus:border-primary focus:bg-white focus:ring-2 focus:ring-primary/15";

function Lbl({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="grid min-w-0 gap-1.5">
      <span className="text-xs font-semibold text-ink">{label}{hint && <span className="ml-1 font-normal text-gray-400">{hint}</span>}</span>
      {children}
    </label>
  );
}

// Row -> server payload (drops blank-name rows; the server also re-validates + caps).
export const boardingPayload = (rows: BoardingRow[]) =>
  rows.filter((r) => r.name.trim()).slice(0, MAX_BOARDING).map((r) => ({
    id: r.id, name: r.name.trim(), subtext: r.subtext.trim(), is_default: Boolean(r.is_default),
    price: r.is_default ? "0" : r.price || "0", // the default point is included in the trek cost
  }));

export default function BoardingEditor({ rows, setRows, disclaimer, setDisclaimer }: {
  rows: BoardingRow[]; setRows: (v: BoardingRow[]) => void;
  disclaimer: string; setDisclaimer: (v: string) => void;
}) {
  const patch = (i: number, k: keyof BoardingRow, v: string) => setRows(rows.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
  const setDefault = (i: number | null) => setRows(rows.map((x, j) => ({ ...x, is_default: j === i })));
  return (
    <div className="space-y-4">
      <p className="-mt-1 text-[11.5px] text-gray-400">
        Pickup points shown at checkout. You can make any point the default: it is already selected for guests and is included in the trek cost. With no default, guests choose. Other prices are added <span className="font-semibold">per traveller</span> (adults + children). Up to {MAX_BOARDING}.
      </p>
      {rows.map((r, i) => (
        <div key={r.id ?? i} className="rounded-xl border border-line bg-slate-50/60 p-4">
          <div className="mb-3 flex items-center justify-between">
            <span className="text-xs font-bold text-ink">Location {i + 1}{r.is_default && " (default)"}</span>
            <span className="flex items-center gap-3">
            <button type="button" aria-pressed={Boolean(r.is_default)} aria-label={`Default: ${r.name.trim() || `location ${i + 1}`}`} onClick={() => setDefault(r.is_default ? null : i)} className="text-xs font-semibold text-primary hover:underline">{r.is_default ? "Remove default" : "Make default"}</button>
            <button type="button" aria-label={`Remove location ${i + 1}`} onClick={() => setRows(rows.filter((_, j) => j !== i))} className="text-gray-400 transition hover:text-red-600"><Trash2 size={15} /></button>
            </span>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <Lbl label="Name"><input className={inp} value={r.name} maxLength={120} onChange={(e) => patch(i, "name", e.target.value)} placeholder="Nagpur" /></Lbl>
            <Lbl label="Subtext" hint="· optional"><input className={inp} value={r.subtext} maxLength={200} onChange={(e) => patch(i, "subtext", e.target.value)} placeholder="Railway station, 9:30 PM" /></Lbl>
            {r.is_default ? (
              <div className="grid min-w-0 content-start gap-1.5"><span className="text-xs font-semibold text-ink">Price</span><span className="py-2.5 text-sm text-gray-600">Included in trek cost</span></div>
            ) : <Lbl label="Price" hint="· ₹ / traveller"><input type="number" min={0} className={inp} value={r.price} onChange={(e) => patch(i, "price", e.target.value)} placeholder="0" /></Lbl>}
          </div>
        </div>
      ))}
      {rows.length < MAX_BOARDING && (
        <button type="button" onClick={() => setRows([...rows, { name: "", subtext: "", price: "" }])} className="inline-flex items-center gap-1.5 rounded-lg border border-dashed border-line px-3 py-2 text-sm font-semibold text-primary transition hover:bg-primary/5"><Plus size={15} /> Add boarding location</button>
      )}
      <Lbl label="Boarding disclaimer" hint="· optional, shown under the picker">
        <textarea className={`${inp} min-h-20`} maxLength={1000} value={disclaimer} onChange={(e) => setDisclaimer(e.target.value)} placeholder="Reporting time is 30 minutes before departure. The bus will not wait for late arrivals." />
      </Lbl>
    </div>
  );
}
