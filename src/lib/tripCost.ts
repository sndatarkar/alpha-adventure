import { z } from "zod";

const amount = z.string().trim().regex(/^\d{1,8}(\.\d{1,2})?$/, "Enter a price in rupees with up to two decimal places.")
  .transform((value) => Math.round(Number(value) * 100))
  .pipe(z.number().max(1_000_000_000));
const optionalAmount = z.union([z.literal("").transform(() => null), amount]);
const name = z.string().trim().min(1, "Enter an add-on name.").max(120);
const rate = z.object({ selling: optionalAmount, discounted: optionalAmount }).refine(
  ({ selling, discounted }) => discounted === null || (selling !== null && discounted <= selling),
  "The discounted price needs a selling price and cannot exceed it.",
);

export const ROOM_TYPES = [
  { key: "triple", label: "Triple sharing" },
  { key: "double", label: "Double sharing" },
  { key: "single", label: "Single sharing" },
] as const;
export type RoomType = (typeof ROOM_TYPES)[number]["key"];
export type RoomCounts = Record<RoomType, number>;
export type RoomLine = { sharing: RoomType; quantity: number; rate: number };
// "add_on" (migration 0042): each traveller pays the trek price PLUS their room rate.
// Absent on bookings priced before 0042, where the room rate replaced the trek price.
export type RoomPricing = "add_on";

/** Booking total, mirroring price_booking() in SQL (0042): room rates are charged on top of the trek price. */
export function bookingTotal(parts: {
  adults: number; children: number; adultUnit: number; childUnit: number;
  roomLines?: { unit: number; quantity: number }[]; addonsTotal: number; boardingTotal: number;
}): number {
  const trekCost = parts.adults * parts.adultUnit + parts.children * parts.childUnit;
  const roomTotal = (parts.roomLines ?? []).reduce((sum, line) => sum + line.unit * line.quantity, 0);
  return trekCost + roomTotal + parts.addonsTotal + parts.boardingTotal;
}

const roomSelection = z.object({
  mode: z.enum(["auto", "manual"]),
  rule: z.enum(["lowest", "best_fit"]),
  room: z.enum(["triple", "double", "single"]).nullable(),
});
/** How checkout pre-fills rooms: auto uses `rule`; manual uses `room`, where null means guests choose. */
export type RoomSelection = z.infer<typeof roomSelection>;
export const DEFAULT_ROOM_SELECTION: RoomSelection = { mode: "manual", rule: "lowest", room: null };

export const tripCostInput = z.object({
  rates: z.object({ triple: rate, double: rate, single: rate }),
  notes: z.string().trim().max(2000),
  addons: z.array(z.object({ id: z.string().uuid().optional(), name, price: amount })).max(20),
  selection: roomSelection.default(DEFAULT_ROOM_SELECTION),
}).refine(({ addons }) => {
  const ids = addons.flatMap(({ id }) => id ? [id] : []);
  return new Set(ids).size === ids.length;
}, "Each existing add-on can appear only once.").refine(
  ({ rates, selection }) => selection.mode !== "manual" || selection.room === null || rates[selection.room].selling !== null,
  "Choose a starting room that has a selling price.",
);

export type TripCostForm = z.input<typeof tripCostInput>;
export type TripCost = Pick<z.output<typeof tripCostInput>, "rates" | "notes" | "selection">;
export type StoredTripCost = { rates?: TripCost["rates"]; notes?: string; selection?: unknown; rows?: (Partial<Record<RoomType, number | null>> & { route?: string; note?: string })[] };

export function readTripCost(cost?: StoredTripCost | null): TripCost {
  const legacy = cost?.rows?.[0];
  const selection = roomSelection.safeParse(cost?.selection);
  return {
    selection: selection.success ? selection.data : DEFAULT_ROOM_SELECTION,
    notes: cost?.notes ?? "",
    rates: cost?.rates ?? {
      triple: { selling: legacy?.triple ?? null, discounted: null },
      double: { selling: legacy?.double ?? null, discounted: null },
      single: { selling: legacy?.single ?? null, discounted: null },
    },
  };
}

export const formatTripPrice = (paise: number) => (paise / 100).toLocaleString("en-IN", {
  style: "currency", currency: "INR", maximumFractionDigits: 2, minimumFractionDigits: 0,
});
