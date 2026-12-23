"use server";

import { maxItineraryPhotos, saveItineraryPhotos } from "@/lib/itineraryPhotos";

import { revalidatePublicTrek } from "@/lib/revalidateTrek";
import { z } from "zod";
import { requireAdmin } from "@/app/admin/data";
import { boardingListSchema, reconcileBoarding } from "../boarding";
import { tripCostInput } from "@/lib/tripCost";
import { depositFields, refineDeposit, depositColumns } from "../deposit";

const slugRe = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const rupees = z.coerce.number().min(0).max(10_000_000); // ₹, converted to paise on save

const packageSchema = z.object({
  name: z.string().trim().min(1, "Package name required"),
  price: rupees,
  inclusions: z.array(z.string().trim().min(1)).default([]),
  cta_label: z.string().trim().min(1).default("Book Now"),
});

// Blank ("" / null) → undefined, so an empty price field means "use base price".
const optRupees = z.preprocess((v) => (v === "" || v == null ? undefined : v), rupees.optional());

const departureSchema = z.object({
  start_date: z.string().min(1, "Date required"),           // yyyy-mm-dd
  end_date: z.string().optional().or(z.literal("")),
  start_time: z.string().optional().or(z.literal("")),
  capacity: z.coerce.number().int().min(1, "Capacity ≥ 1"),
  price_override: optRupees,                                 // ₹, blank = base price
  status: z.enum(["scheduled", "open", "full", "closed", "cancelled", "completed"]).default("open"),
});

const trekSchema = z.object({
  // basics
  title: z.string().trim().min(1, "Title required").max(160),
  slug: z.string().trim().toLowerCase().regex(slugRe, "Slug must be kebab-case (a-z, 0-9, hyphens)"),
  summary: z.string().trim().min(1, "Summary required").max(500),
  overview: z.string().trim().min(1, "Overview required"),
  hero_image: z.string().trim().min(1, "Hero image required"),
  base_price: rupees,
  tripCost: tripCostInput.optional(),
  difficulty: z.enum(["beginner", "moderate", "difficult"]).nullable(),
  status: z.enum(["draft", "published"]).default("draft"),
  // listing membership
  group: z.enum(["sahyadri", "himalayan", "central", "backpacking", "near-nagpur"]).optional().or(z.literal("")),
  tags: z.array(z.string().trim().min(1)).default([]),
  badge: z.string().trim().max(60).optional().or(z.literal("")),
  // facts (optional)
  region: z.string().trim().max(120).optional().or(z.literal("")),
  location: z.string().trim().max(160).optional().or(z.literal("")),
  state: z.string().trim().max(120).optional().or(z.literal("")),
  duration_days: z.coerce.number().int().min(0).max(60).optional(),
  altitude: z.string().trim().max(120).optional().or(z.literal("")),
  base_camp: z.string().trim().max(160).optional().or(z.literal("")),
  best_season: z.string().trim().max(120).optional().or(z.literal("")),
  group_size: z.string().trim().max(120).optional().or(z.literal("")),
  featured: z.boolean().default(false),
  // trek-detail extras (migration 0027)
  brochure_url: z.string().trim().max(500).optional().or(z.literal("")),
  suitable_age: z.string().trim().max(120).optional().or(z.literal("")),
  accommodation: z.string().trim().max(200).optional().or(z.literal("")),
  fitness_criteria: z.string().trim().max(500).optional().or(z.literal("")),
  not_to_miss: z.array(z.string().trim().min(1)).default([]),
  notes: z.array(z.string().trim().min(1)).default([]),
  // children
  inclusions: z.array(z.string().trim().min(1)).default([]),
  exclusions: z.array(z.string().trim().min(1)).default([]),
  packages: z.array(packageSchema).default([]),
  itinerary: z.array(z.object({
    day_no: z.number().int().min(-32768).max(32767),
    title: z.string().trim().min(1),
    description: z.string().trim().optional().or(z.literal("")),
    image: z.union([z.string().trim(), z.array(z.string().trim()).max(maxItineraryPhotos, "An itinerary day can have up to two photos.")]).optional(),
    trek_distance: z.string().trim().max(60).optional().or(z.literal("")),
    trek_duration: z.string().trim().max(60).optional().or(z.literal("")),
    drive_distance: z.string().trim().max(60).optional().or(z.literal("")),
    drive_duration: z.string().trim().max(60).optional().or(z.literal("")),
    altitude_gain: z.string().trim().max(60).optional().or(z.literal("")),
    altitude_loss: z.string().trim().max(60).optional().or(z.literal("")),
    meals: z.string().trim().max(120).optional().or(z.literal("")),
  })).refine((days) => new Set(days.map((day) => day.day_no)).size === days.length, "Itinerary day numbers must be unique.").default([]),
  faqs: z.array(z.object({
    question: z.string().trim().min(1),
    answer: z.string().trim().min(1),
  })).default([]),
  gallery: z.array(z.object({
    image_url: z.string().trim().min(1),
    caption: z.string().trim().optional().or(z.literal("")),
  })).default([]),
  departures: z.array(departureSchema).default([]),
  // boarding locations (migration 0029): max 4, priced per traveller
  boarding: boardingListSchema,
  boarding_disclaimer: z.string().trim().max(1000).optional().or(z.literal("")),
  // deposit config (migration 0030): percent => whole 1-100, flat => rupees (stored as paise)
  ...depositFields,
}).superRefine(refineDeposit);

export type CreateTrekInput = z.input<typeof trekSchema>;
type Result = { ok: true; slug: string } | { ok: false; error: string };

const toPaise = (r: number) => Math.round(r * 100);
const blank = (v: string | undefined) => (v && v.trim() ? v.trim() : null);

export async function createTrek(raw: unknown): Promise<Result> {
  const { admin } = await requireAdmin(); // redirects if not admin/staff

  const parsed = trekSchema.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid input." };
  }
  const t = parsed.data;

  // Slug must be unique.
  const { data: existing } = await admin.from("treks").select("id").eq("slug", t.slug).maybeSingle();
  if (existing) return { ok: false, error: `Slug "${t.slug}" is already taken.` };

  const { data: trek, error } = await admin
    .from("treks")
    .insert({
      title: t.title,
      slug: t.slug,
      summary: t.summary,
      overview: t.overview,
      hero_image: t.hero_image,
      base_price: toPaise(t.base_price),
      ...(t.tripCost && (t.tripCost.notes || Object.values(t.tripCost.rates).some(rate => rate.selling !== null))
        ? { trip_cost: { rates: t.tripCost.rates, notes: t.tripCost.notes, selection: t.tripCost.selection } }
        : {}),
      difficulty: t.difficulty,
      status: t.status,
      published_at: t.status === "published" ? new Date().toISOString() : null,
      group: blank(t.group),
      tags: t.tags,
      badge: blank(t.badge),
      duration_label: t.duration_days ? `${t.duration_days} Day${t.duration_days > 1 ? "s" : ""}` : null,
      region: blank(t.region),
      location: blank(t.location),
      state: blank(t.state),
      duration_days: t.duration_days ?? null,
      altitude: blank(t.altitude),
      base_camp: blank(t.base_camp),
      best_season: blank(t.best_season),
      group_size: blank(t.group_size),
      featured: t.featured,
      brochure_url: blank(t.brochure_url),
      suitable_age: blank(t.suitable_age),
      accommodation: blank(t.accommodation),
      fitness_criteria: blank(t.fitness_criteria),
      not_to_miss: t.not_to_miss,
      notes: t.notes,
      boarding_disclaimer: blank(t.boarding_disclaimer),
      ...depositColumns(t),
    })
    .select("id,slug")
    .single();

  if (error || !trek) {
    console.error("[createTrek] insert failed:", error?.message);
    return { ok: false, error: "Could not create the trek. Please try again." };
  }

  // Children (best-effort inserts; a child failure shouldn't orphan the trek —
  // it's already created and editable, so we surface a soft warning via logs).
  const jobs = [];
  if (t.inclusions.length) {
    jobs.push(admin.from("inclusions").insert(t.inclusions.map((text, sort) => ({ trek_id: trek.id, text, sort }))));
  }
  if (t.exclusions.length) {
    jobs.push(admin.from("exclusions").insert(t.exclusions.map((text, sort) => ({ trek_id: trek.id, text, sort }))));
  }
  if (t.packages.length) {
    jobs.push(admin.from("pricing_packages").insert(
      t.packages.map((p, sort) => ({
        trek_id: trek.id,
        name: p.name,
        price: toPaise(p.price),
        inclusions: p.inclusions,
        cta_label: p.cta_label,
        sort,
      })),
    ));
  }
  if (t.departures.length) {
    jobs.push(admin.from("trek_departures").insert(
      t.departures.map((d) => ({
        trek_id: trek.id,
        start_date: d.start_date,
        end_date: blank(d.end_date),
        start_time: blank(d.start_time),
        capacity: d.capacity,
        price_override: d.price_override != null ? toPaise(d.price_override) : null,
        status: d.status,
      })),
    ));
  }
  if (t.itinerary.length) {
    jobs.push(admin.from("itinerary_days").insert(
      t.itinerary.map((d) => ({
        trek_id: trek.id, day_no: d.day_no, title: d.title, description: blank(d.description), image: saveItineraryPhotos(d.image),
        trek_distance: blank(d.trek_distance), trek_duration: blank(d.trek_duration),
        drive_distance: blank(d.drive_distance), drive_duration: blank(d.drive_duration),
        altitude_gain: blank(d.altitude_gain), altitude_loss: blank(d.altitude_loss), meals: blank(d.meals),
      })),
    ));
  }
  if (t.faqs.length) {
    jobs.push(admin.from("trek_faqs").insert(t.faqs.map((q, sort) => ({ trek_id: trek.id, question: q.question, answer: q.answer, sort }))));
  }
  if (t.gallery.length) {
    jobs.push(admin.from("trek_gallery").insert(t.gallery.map((g, sort_order) => ({ trek_id: trek.id, image_url: g.image_url, caption: blank(g.caption), sort_order }))));
  }
  const results = await Promise.all(jobs);
  for (const r of results) if (r.error) console.error("[createTrek] child insert failed:", r.error.message);
  await reconcileBoarding(admin, trek.id, t.boarding);

  revalidatePublicTrek(trek.slug);
  return { ok: true, slug: trek.slug };
}
