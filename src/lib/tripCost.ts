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

export const tripCostInput = z.object({
  rates: z.object({ triple: rate, double: rate, single: rate }),
  notes: z.string().trim().max(2000),
  addons: z.array(z.object({ id: z.string().uuid().optional(), name, price: amount })).max(20),
}).refine(({ addons }) => {
  const ids = addons.flatMap(({ id }) => id ? [id] : []);
  return new Set(ids).size === ids.length;
}, "Each existing add-on can appear only once.");

export type TripCostForm = z.input<typeof tripCostInput>;
export type TripCost = Pick<z.output<typeof tripCostInput>, "rates" | "notes">;
export type StoredTripCost = { rates?: TripCost["rates"]; notes?: string; rows?: Partial<Record<RoomType, number | null>>[] };

export function readTripCost(cost?: StoredTripCost | null): TripCost {
  const legacy = cost?.rows?.[0];
  return {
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
