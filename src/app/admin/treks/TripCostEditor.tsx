"use client";

import { notifyError } from "@/lib/formErrors";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { DEFAULT_ROOM_SELECTION, ROOM_TYPES, type TripCostForm } from "@/lib/tripCost";
import RoomSelectionFields from "./RoomSelectionFields";
import { saveTripCost } from "./actions";

const inputClass = "w-full rounded-lg border border-line px-3 py-2 text-sm";

export default function TripCostEditor({ slug, initial }: { slug: string; initial: TripCostForm }) {
  const [value, setValue] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean }>();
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
        notifyError(result.error);
        setMessage({ text: result.error, error: true });
      }
    } catch {
      notifyError("Could not save pricing. Reload to check the latest values.");
      setMessage({ text: "Could not save pricing. Reload to check the latest values.", error: true });
    } finally {
      setSaving(false);
    }
  }

  return (
    <fieldset disabled={saving} className="min-w-0 space-y-4">
      <RoomRateFields value={value} setValue={setValue} />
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
      <Button type="button" onClick={save}>{saving ? "Saving…" : "Save room sharing and add-ons"}</Button>
      {message && <p role={message.error ? undefined : "status"} className={message.error ? "text-sm text-red-700" : "text-sm text-green-700"}>{message.text}</p>}
    </fieldset>
  );
}

export function RoomRateFields({ value, setValue }: { value: TripCostForm; setValue: (next: TripCostForm) => void }) {
  return (
    <div className="space-y-4">
      <p className="text-sm text-gray-600">Enter the extra charge per traveller in rupees. Leave unavailable room types blank. Enter 0 for an included option. A discount replaces the selling price.</p>
      <div className="overflow-x-auto rounded-lg border border-line">
        <table className="w-full min-w-[360px] text-left text-sm">
          <thead className="bg-page"><tr>
            <th scope="col" className="p-2">Room sharing</th>
            <th scope="col" className="p-2">Selling cost</th>
            <th scope="col" className="p-2">Discounted cost</th>
          </tr></thead>
          <tbody>
            {ROOM_TYPES.map(({ key, label }) => (
              <tr key={key} className="border-t border-line">
                <th scope="row" className="p-2 font-medium">{label}</th>
                {(["selling", "discounted"] as const).map((field) => (
                  <td key={field} className="p-2">
                    <input className={inputClass} inputMode="decimal" aria-label={`${label} ${field} cost`}
                      value={value.rates[key][field]} onChange={(event) => setValue({
                        ...value,
                        rates: { ...value.rates, [key]: { ...value.rates[key], [field]: event.target.value } },
                      })} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <RoomSelectionFields value={value.selection ?? DEFAULT_ROOM_SELECTION} rates={value.rates} onChange={(selection) => setValue({ ...value, selection })} />
      <label className="block space-y-1 text-sm font-semibold">
        <span>Pricing notes</span>
        <textarea className={inputClass} rows={3} value={value.notes} onChange={(event) => setValue({ ...value, notes: event.target.value })} />
      </label>
    </div>
  );
}
