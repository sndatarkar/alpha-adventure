import { z } from "zod";
import { MAX_ROOM_OPTIONS } from "../../lib/tripCost";

// Validation for the booking flow (zod at the trust boundary — see
// docs/V2_DECISIONS.md). Amounts are NEVER accepted from the client; the server
// prices via price_booking(). Only structural/contact inputs are validated here.

export const genderEnum = z.enum(["male", "female", "other", "prefer_not_to_say"]);

export const travellerSchema = z.object({
  full_name: z.string().trim().min(1, "Name is required.").max(120),
  age: z.number().int().min(1).max(120).nullable().optional(),
  gender: genderEnum.nullable().optional(),
  phone: z.string().trim().max(40).optional().or(z.literal("")).transform((v) => v || null),
  email: z.string().trim().max(200).optional().or(z.literal("")).transform((v) => v || null),
  emergency_contact_phone: z
    .string()
    .trim()
    .max(40)
    .optional()
    .or(z.literal(""))
    .transform((v) => v || null),
  is_lead: z.boolean().default(false),
});

export const addonSelectionSchema = z.object({
  addon_id: z.string().uuid(),
  quantity: z.number().int().positive(),
});

const roomQuantity = z.number().int().min(0).max(40);
// Option id -> travellers. Which ids are real is checked against the trek by price_booking.
const roomCounts = z.record(z.string().regex(/^[A-Za-z0-9-]{1,40}$/), roomQuantity)
  .refine((counts) => Object.keys(counts).length <= MAX_ROOM_OPTIONS, "Too many room-sharing options.");

export const createDraftSchema = z
  .object({
    trek_id: z.string().uuid(),
    departure_id: z.string().uuid(),
    adults: z.number().int().min(1, "At least one adult.").max(20),
    children: z.number().int().min(0).max(20),
    contact_name: z.string().trim().min(1).max(120),
    contact_phone: z.string().trim().max(40).optional().or(z.literal("")).transform((v) => v || null),
    travellers: z.array(travellerSchema).max(40).default([]),
    addons: z.array(addonSelectionSchema).max(20).default([]),
    account_manager_id: z.string().uuid().nullable().optional(),
    room_selection: z.object({
      quantities: roomCounts,
    }).nullable().optional(),
    boarding_location_id: z.string().uuid().nullable().optional(),
  })
  .refine((v) => !v.room_selection || Object.values(v.room_selection.quantities).reduce((sum, count) => sum + count, 0) === v.adults + v.children,
    { path: ["room_selection"], message: "Choose a room-sharing rate for every traveller." });

export const emailSchema = z
  .string()
  .trim()
  .min(1, "Email is required.")
  .max(200)
  .email("Enter a valid email address.");

// Password policy: 8+ chars, one uppercase, one digit, one special.
export const passwordSchema = z
  .string()
  .min(8, "Use at least 8 characters.")
  .regex(/[A-Z]/, "Add an uppercase letter.")
  .regex(/\d/, "Add a number.")
  .regex(/[^A-Za-z0-9]/, "Add a special character.");

export const nameSchema = z.string().trim().min(2, "Enter your name.").max(80);

// True when the password does NOT embed the user's identity (a name token of
// length >= 3, or the email local-part). Case-insensitive substring check.
export function passwordDisallowsIdentity(pw: string, id: { name?: string; email?: string }): boolean {
  const lower = pw.toLowerCase();
  const tokens: string[] = [];
  if (id.name) tokens.push(...id.name.toLowerCase().split(/\s+/));
  if (id.email) tokens.push(id.email.toLowerCase().split("@")[0] ?? "");
  return !tokens.some((t) => t.length >= 3 && lower.includes(t));
}

export type CreateDraftInput = z.infer<typeof createDraftSchema>;
export type TravellerInput = z.infer<typeof travellerSchema>;
