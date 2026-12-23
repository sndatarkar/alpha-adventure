"use client";

import { useId } from "react";
import { type RoomOptionForm, type RoomSelection } from "@/lib/tripCost";

type Option<T> = { value: T; label: string; hint?: string };

function ChoiceGroup<T extends string | null>({ legend, options, value, onSelect }: {
  legend: string; options: Option<T>[]; value: T; onSelect: (next: T) => void;
}) {
  const name = useId();
  return (
    <fieldset className="min-w-0">
      <legend className="mb-2 text-sm font-semibold text-ink">{legend}</legend>
      <div className="grid gap-2 sm:grid-cols-2">
        {options.map((option) => (
          <label key={option.value ?? "none"} className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-line px-3 py-2.5 text-sm transition hover:border-primary/50 has-[:checked]:border-primary has-[:checked]:bg-primary/5">
            <input type="radio" name={name} className="mt-1 accent-primary" checked={value === option.value} onChange={() => onSelect(option.value)} />
            <span>
              <span className="block font-medium text-ink">{option.label}</span>
              {option.hint && <span className="block text-gray-600">{option.hint}</span>}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** How checkout pre-fills rooms for this trek. */
export default function RoomSelectionFields({ value, rooms, onChange }: {
  value: RoomSelection; rooms: RoomOptionForm[]; onChange: (next: RoomSelection) => void;
}) {
  const priced = (room: RoomOptionForm) => room.selling.trim() !== "";
  const starting: Option<RoomSelection["room"]>[] = rooms
    .filter((room) => priced(room) || value.room === room.id)
    .map((room) => ({ value: room.id, label: room.name.trim() || "Unnamed option", hint: priced(room) ? undefined : "Add a selling price to use this room." }));

  return (
    <div className="space-y-4">
      <ChoiceGroup<RoomSelection["mode"]> legend="Default selection" value={value.mode} onSelect={(mode) => onChange({ ...value, mode })} options={[
        { value: "auto", label: "Auto", hint: "The system fills rooms for the group size." },
        { value: "manual", label: "Manual", hint: "You choose the starting room." },
      ]} />
      {value.mode === "auto" ? (
        <ChoiceGroup<RoomSelection["rule"]> legend="Auto rule" value={value.rule} onSelect={(rule) => onChange({ ...value, rule })} options={[
          { value: "lowest", label: "Lowest price", hint: "Smallest extra charge." },
          { value: "best_fit", label: "Best fit", hint: "Fewest empty beds. This can choose a dearer room." },
        ]} />
      ) : (
        <ChoiceGroup<RoomSelection["room"]> legend="Starting room" value={value.room} onSelect={(room) => onChange({ ...value, room })} options={[
          ...starting,
          { value: null, label: "No default", hint: "Guests choose every room themselves." },
        ]} />
      )}
      <p className="text-sm text-gray-600">Guests can change the rooms at checkout.</p>
    </div>
  );
}
