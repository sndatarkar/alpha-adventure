import { z } from "zod";

const amount = z.string().trim().regex(/^\d{1,8}(\.\d{1,2})?$/, "Enter a price in rupees with up to two decimal places.")
  .transform((value) => Math.round(Number(value) * 100))
  .pipe(z.number().max(1_000_000_000));
const optionalAmount = z.union([z.literal("").transform(() => null), amount]);
const name = z.string().trim().min(1, "Enter a name for each route and add-on.").max(120);
const route = z.object({
  route: name,
  note: z.string().trim().max(250),
  double: optionalAmount,
  triple: optionalAmount,
}).refine((row) => row.double !== null || row.triple !== null, "Enter at least one room price per route.");

export const tripCostInput = z.object({
  rows: z.array(route).max(20),
  notes: z.string().trim().max(2000),
  addons: z.array(z.object({ id: z.string().uuid().optional(), name, price: amount })).max(20),
}).refine(({ addons }) => {
  const ids = addons.flatMap(({ id }) => id ? [id] : []);
  return new Set(ids).size === ids.length;
}, "Each existing add-on can appear only once.");

export type TripCost = Pick<z.output<typeof tripCostInput>, "rows" | "notes">;
export type TripCostForm = z.input<typeof tripCostInput>;
export const formatTripPrice = (paise: number) => (paise / 100).toLocaleString("en-IN", {
  style: "currency", currency: "INR", maximumFractionDigits: 2, minimumFractionDigits: 0,
});
