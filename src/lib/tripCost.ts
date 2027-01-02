import { z } from "zod";

const amount = z.string().trim().regex(/^\d{1,8}(\.\d{1,2})?$/, "Enter a price in rupees with up to two decimal places.")
  .transform((value) => Math.round(Number(value) * 100))
  .pipe(z.number().max(1_000_000_000));
const optionalAmount = z.union([z.literal("").transform(() => null), amount]);
const name = z.string().trim().min(1, "Enter an add-on name.").max(120);

export const MAX_ROOM_OPTIONS = 20;
const sleepsError = "Enter how many people each option sleeps, from 1 to 20.";
const roomOption = z.object({
  id: z.string().regex(/^[A-Za-z0-9-]{1,40}$/),
  name: z.string().trim().min(1, "Enter a name for each sharing option.").max(60, "Keep each sharing option name to 60 characters."),
  sleeps: z.string().trim().regex(/^\d{1,2}$/, sleepsError).transform(Number).pipe(z.number().min(1, sleepsError).max(20, sleepsError)),
  selling: optionalAmount,
  discounted: optionalAmount,
}).refine(
  ({ selling, discounted }) => discounted === null || (selling !== null && discounted <= selling),
  "The discounted price needs a selling price and cannot exceed it.",
);

/** One way to share a room on a trek. Prices are paise per traveller; no selling price hides it from guests. */
export type RoomOption = z.output<typeof roomOption>;
export type RoomOptionForm = z.input<typeof roomOption>;
/** Travellers per room option, keyed by option id. */
export type RoomCounts = Record<string, number>;

/** What a new trek starts with. Treks saved before custom options (migration 0046) also use these ids. */
export const DEFAULT_ROOMS: RoomOptionForm[] = [
  { id: "triple", name: "Triple sharing", sleeps: "3", selling: "", discounted: "" },
  { id: "double", name: "Double sharing", sleeps: "2", selling: "", discounted: "" },
  { id: "single", name: "Single sharing", sleeps: "1", selling: "", discounted: "" },
];
export const roomRate = (room: RoomOption) => room.discounted ?? room.selling;
/** Name for a booked line; lines saved before custom options carry only the id. */
export const roomLineLabel = (line: RoomLine) =>
  line.label ?? DEFAULT_ROOMS.find(({ id }) => id === line.sharing)?.name ?? "Room sharing";

export type RoomLine = { sharing: string; label?: string; quantity: number; rate: number };
// "add_on" (migration 0042): each traveller pays the trek price PLUS their room rate.
// Absent on bookings priced before 0042, where the room rate replaced the trek price.
export type RoomPricing = "add_on";

/** GST in paise, rounded to the rupee. `taxable` excludes the boarding charge. Mirrors price_booking() in SQL (0049). */
export const gstAmount = (taxable: number, percent: number) =>
  Math.round((taxable * Math.round(percent * 100)) / 1_000_000) * 100;

/** Booking total before GST, mirroring price_booking() in SQL (0042): room rates are charged on top of the trek price. */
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
  room: z.string().max(40).nullable(),
});
/** How checkout pre-fills rooms: auto uses `rule`; manual uses `room` (an option id), where null means guests choose. */
export type RoomSelection = z.infer<typeof roomSelection>;
export const DEFAULT_ROOM_SELECTION: RoomSelection = { mode: "manual", rule: "lowest", room: null };

const gstError = "Enter a GST rate from 0 to 40, for example 5.";
/** Percent added on top of everything except the boarding charge; blank or 0 means none is added. */
const gst = z.string().trim().regex(/^(\d{1,2}(\.\d{1,2})?)?$/, gstError).transform(Number).pipe(z.number().max(40, gstError));

const tripCostFields = z.object({
  rooms: z.array(roomOption).max(MAX_ROOM_OPTIONS, `Add up to ${MAX_ROOM_OPTIONS} sharing options.`),
  notes: z.string().trim().max(2000),
  addons: z.array(z.object({ id: z.string().uuid().optional(), name, price: amount })).max(20),
  selection: roomSelection.default(DEFAULT_ROOM_SELECTION),
  gst: gst.default(0),
}).refine(({ addons }) => {
  const ids = addons.flatMap(({ id }) => id ? [id] : []);
  return new Set(ids).size === ids.length;
}, "Each existing add-on can appear only once.").refine(
  ({ rooms }) => new Set(rooms.map(({ name }) => name.toLowerCase())).size === rooms.length
    && new Set(rooms.map(({ id }) => id)).size === rooms.length,
  "Give each sharing option a different name.",
).refine(
  ({ rooms, selection }) => selection.mode !== "manual" || selection.room === null
    || rooms.some(({ id }) => id === selection.room),
  "Choose a default room from this trek's sharing options.",
);

export type TripCostForm = z.input<typeof tripCostFields>;

/** The admin's default room. The trek cost already covers it, so it never has an extra charge. */
export const includedRoomId = (selection?: RoomSelection) => selection?.mode === "manual" ? selection.room : null;

export const tripCostInput = z.preprocess((raw) => {
  const form = raw as TripCostForm | null | undefined;
  const included = includedRoomId(form?.selection);
  if (!form || !included || !Array.isArray(form.rooms)) return raw;
  // Runs before validation, so a price typed before the room became the default can't block saving.
  return { ...form, rooms: form.rooms.map((room) => room?.id === included ? { ...room, selling: "0", discounted: "" } : room) };
}, tripCostFields);

export type TripCost = Pick<z.output<typeof tripCostFields>, "rooms" | "notes" | "selection" | "gst">;
type LegacyKey = "triple" | "double" | "single";
type LegacyRate = { selling: number | null; discounted: number | null };
export type StoredTripCost = {
  rooms?: RoomOption[]; rates?: Record<LegacyKey, LegacyRate>; notes?: string; selection?: unknown; gst_percent?: unknown;
  rows?: (Partial<Record<LegacyKey, number | null>> & { route?: string; note?: string })[];
};

export function readTripCost(cost?: StoredTripCost | null): TripCost {
  const legacy = cost?.rows?.[0];
  const selection = roomSelection.safeParse(cost?.selection);
  return {
    selection: selection.success ? selection.data : DEFAULT_ROOM_SELECTION,
    notes: cost?.notes ?? "",
    gst: typeof cost?.gst_percent === "number" ? cost.gst_percent : 0,
    rooms: cost?.rooms ?? DEFAULT_ROOMS.map(({ id, name, sleeps }) => {
      const key = id as LegacyKey;
      const rate = cost?.rates ? cost.rates[key] : { selling: legacy?.[key] ?? null, discounted: null };
      return { id, name, sleeps: Number(sleeps), selling: rate?.selling ?? null, discounted: rate?.discounted ?? null };
    }),
  };
}

const priceInput = (paise: number | null) => paise === null ? "" : String(paise / 100);
export const roomsToForm = (rooms: RoomOption[]): RoomOptionForm[] => rooms.map(({ id, name, sleeps, selling, discounted }) => ({
  id, name, sleeps: String(sleeps), selling: priceInput(selling), discounted: priceInput(discounted),
}));

export const formatTripPrice = (paise: number) => (paise / 100).toLocaleString("en-IN", {
  style: "currency", currency: "INR", maximumFractionDigits: 2, minimumFractionDigits: 0,
});
