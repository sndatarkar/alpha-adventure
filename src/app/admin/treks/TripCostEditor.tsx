"use client";

import { notifyError } from "@/lib/formErrors";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { DEFAULT_ROOM_SELECTION, MAX_ROOM_OPTIONS, includedRoomId, type RoomOptionForm, type TripCostForm } from "@/lib/tripCost";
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
      <GstField value={value} setValue={setValue} />
      <Button type="button" onClick={save}>{saving ? "Saving…" : "Save room sharing and add-ons"}</Button>
      {message && <p role={message.error ? undefined : "status"} className={message.error ? "text-sm text-red-700" : "text-sm text-green-700"}>{message.text}</p>}
    </fieldset>
  );
}

export function GstField({ value, setValue }: { value: TripCostForm; setValue: (next: TripCostForm) => void }) {
  return (
    <div className="space-y-2 border-t border-line pt-4">
      <label htmlFor="trek-gst" className="block text-sm font-bold text-ink">GST (%)</label>
      <p id="trek-gst-help" className="text-sm text-gray-600">Added on top of the trek cost, room sharing and add-ons. Boarding point charges are not taxed. Guests see it as its own line. Leave blank to add no GST and hide the line.</p>
      <input id="trek-gst" aria-describedby="trek-gst-help" className="w-24 rounded-lg border border-line px-3 py-2 text-sm" inputMode="decimal" maxLength={5} placeholder="5" value={value.gst ?? ""} onChange={(event) => setValue({ ...value, gst: event.target.value })} />
    </div>
  );
}

export function RoomRateFields({ value, setValue }: { value: TripCostForm; setValue: (next: TripCostForm) => void }) {
  const [addedId, setAddedId] = useState<string>();
  const addButton = useRef<HTMLButtonElement>(null);
  const { rooms } = value;
  const selection = value.selection ?? DEFAULT_ROOM_SELECTION;
  const included = includedRoomId(selection);
  const update = (id: string, patch: Partial<RoomOptionForm>) =>
    setValue({ ...value, rooms: rooms.map((room) => room.id === id ? { ...room, ...patch } : room) });
  function add() {
    const id = crypto.randomUUID();
    setAddedId(id);
    setValue({ ...value, rooms: [...rooms, { id, name: "", sleeps: "", selling: "", discounted: "" }] });
  }
  function remove(id: string) {
    setValue({
      ...value, rooms: rooms.filter((room) => room.id !== id),
      selection: selection.room === id ? { ...selection, room: null } : selection,
    });
    addButton.current?.focus(); // the pressed button disappears with its row
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-gray-600">Add as many sharing options as this trek needs. Enter the extra charge per traveller in rupees. Leave the selling cost blank to hide an option, or enter 0 if it is included. A discount replaces the selling price. The default room has no extra charge.</p>
      {rooms.length > 0 && (
        <div className="overflow-x-auto rounded-lg border border-line">
          <table className="w-full min-w-[600px] table-fixed text-left text-sm">
            <thead className="bg-page"><tr>
              <th scope="col" className="p-2">Room sharing</th>
              <th scope="col" className="w-20 p-2">Sleeps</th>
              <th scope="col" className="w-28 p-2">Selling cost</th>
              <th scope="col" className="w-32 p-2">Discounted cost</th>
              <th scope="col" className="w-32 p-2"><span className="sr-only">Remove</span></th>
            </tr></thead>
            <tbody>
              {rooms.map((room, index) => {
                const label = room.name.trim() || `Option ${index + 1}`;
                return (
                  <tr key={room.id} className="border-t border-line">
                    <td className="p-2"><input className={inputClass} autoFocus={room.id === addedId} maxLength={60} placeholder="Quad sharing" aria-label={`Sharing option ${index + 1} name`} value={room.name} onChange={(event) => update(room.id, { name: event.target.value })} /></td>
                    <td className="p-2"><input className={inputClass} inputMode="numeric" maxLength={2} placeholder="4" aria-label={`${label} sleeps`} value={room.sleeps} onChange={(event) => update(room.id, { sleeps: event.target.value })} /></td>
                    {room.id === included ? <td colSpan={2} className="p-2 text-gray-600">Included in trek cost</td> : (["selling", "discounted"] as const).map((field) => (
                      <td key={field} className="p-2"><input className={inputClass} inputMode="decimal" aria-label={`${label} ${field} cost`} value={room[field]} onChange={(event) => update(room.id, { [field]: event.target.value })} /></td>
                    ))}
                    <td className="p-2"><Button type="button" variant="secondary" size="sm" aria-label={`Remove ${label}`} onClick={() => remove(room.id)}>Remove</Button></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <Button ref={addButton} type="button" variant="secondary" size="sm" disabled={rooms.length >= MAX_ROOM_OPTIONS} onClick={add}>Add sharing option</Button>
      <RoomSelectionFields value={selection} rooms={rooms} onChange={(next) => setValue({ ...value, selection: next })} />
      <label className="block space-y-1 text-sm font-semibold">
        <span>Pricing notes</span>
        <textarea className={inputClass} rows={3} value={value.notes} onChange={(event) => setValue({ ...value, notes: event.target.value })} />
      </label>
    </div>
  );
}
