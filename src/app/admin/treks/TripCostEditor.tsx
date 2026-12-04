"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import type { TripCostForm } from "@/lib/tripCost";
import { saveTripCost } from "./actions";

const emptyRow = { route: "", note: "", double: "", triple: "" };
const inputClass = "w-full rounded-lg border border-line px-3 py-2 text-sm";

export default function TripCostEditor({ slug, initial }: { slug: string; initial: TripCostForm }) {
  const [value, setValue] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean }>();
  const updateRow = (index: number, patch: Partial<TripCostForm["rows"][number]>) =>
    setValue({ ...value, rows: value.rows.map((row, i) => i === index ? { ...row, ...patch } : row) });
  const updateAddon = (index: number, patch: Partial<TripCostForm["addons"][number]>) =>
    setValue({ ...value, addons: value.addons.map((addon, i) => i === index ? { ...addon, ...patch } : addon) });

  async function save() {
    setSaving(true);
    setMessage(undefined);
    try {
      const result = await saveTripCost(slug, value);
      if (result.ok) {
        setValue({ ...value, addons: result.addons });
        setMessage({ text: "Trip cost and add-ons saved.", error: false });
      } else {
        setMessage({ text: result.error, error: true });
      }
    } catch {
      setMessage({ text: "Could not save pricing. Reload to check the latest values.", error: true });
    } finally {
      setSaving(false);
    }
  }

  return (
    <fieldset disabled={saving} className="min-w-0 space-y-4">
      <p className="text-sm text-gray-600">Enter per-person rates in rupees. Leave a room rate blank if it is unavailable. Guests enquire to confirm these rates.</p>
      {value.rows.length > 0 && (
        <div className="overflow-x-auto rounded-lg border border-line">
          <table className="w-full min-w-[460px] text-left text-sm">
            <thead className="bg-page">
              <tr>
                <th scope="col" className="p-2">Pickup – drop</th>
                <th scope="col" className="p-2">Double sharing</th>
                <th scope="col" className="p-2">Triple sharing</th>
                <th scope="col" className="p-2"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {value.rows.map((row, index) => (
                <tr key={index} className="border-t border-line">
                  <td className="min-w-40 space-y-1 p-2">
                    <input className={inputClass} aria-label={`Route ${index + 1}`} placeholder="Pickup – drop" value={row.route} onChange={(event) => updateRow(index, { route: event.target.value })} />
                    <input className={inputClass} aria-label={`Route ${index + 1} note`} placeholder="Optional route note" value={row.note} onChange={(event) => updateRow(index, { note: event.target.value })} />
                  </td>
                  <td className="w-28 p-2"><input className={inputClass} inputMode="decimal" aria-label={`Route ${index + 1} double sharing price`} value={row.double} onChange={(event) => updateRow(index, { double: event.target.value })} /></td>
                  <td className="w-28 p-2"><input className={inputClass} inputMode="decimal" aria-label={`Route ${index + 1} triple sharing price`} value={row.triple} onChange={(event) => updateRow(index, { triple: event.target.value })} /></td>
                  <td className="p-2"><Button type="button" variant="secondary" size="sm" aria-label={`Remove route ${index + 1}`} onClick={() => setValue({ ...value, rows: value.rows.filter((_, i) => i !== index) })}>Remove</Button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Button type="button" variant="secondary" size="sm" disabled={value.rows.length >= 20} onClick={() => setValue({ ...value, rows: [...value.rows, emptyRow] })}>Add route</Button>
      {value.rows.length > 0 && (
        <label className="block space-y-1 text-sm font-semibold">
          <span>Pricing notes</span>
          <textarea className={inputClass} rows={3} value={value.notes} onChange={(event) => setValue({ ...value, notes: event.target.value })} />
        </label>
      )}
      <div className="space-y-2 border-t border-line pt-4">
        <h3 className="text-sm font-bold text-ink">Optional add-ons</h3>
        <p className="text-sm text-gray-600">Guests can select these at checkout. Prices apply per traveller.</p>
        {value.addons.map((addon, index) => (
          <div key={index} className="grid grid-cols-[minmax(0,1fr)_6rem_auto] items-center gap-2">
            <input className={inputClass} aria-label={`Add-on ${index + 1} name`} placeholder="Add-on name" value={addon.name} onChange={(event) => updateAddon(index, { name: event.target.value })} />
            <input className={inputClass} inputMode="decimal" aria-label={`Add-on ${index + 1} price in rupees`} placeholder="Price (₹)" value={addon.price} onChange={(event) => updateAddon(index, { price: event.target.value })} />
            <Button type="button" variant="secondary" size="sm" aria-label={`Remove add-on ${index + 1}`} onClick={() => setValue({ ...value, addons: value.addons.filter((_, i) => i !== index) })}>Remove</Button>
          </div>
        ))}
        <Button type="button" variant="secondary" size="sm" disabled={value.addons.length >= 20} onClick={() => setValue({ ...value, addons: [...value.addons, { name: "", price: "" }] })}>Add optional add-on</Button>
      </div>
      <Button type="button" onClick={save}>{saving ? "Saving…" : "Save trip cost and add-ons"}</Button>
      {message && <p role={message.error ? "alert" : "status"} className={message.error ? "text-sm text-red-700" : "text-sm text-green-700"}>{message.text}</p>}
    </fieldset>
  );
}
