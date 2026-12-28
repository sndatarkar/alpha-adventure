"use server";

import { maxItineraryPhotos, saveItineraryPhotos } from "@/lib/itineraryPhotos";

import { revalidatePublicTrek } from "@/lib/revalidateTrek";
import { revalidatePath } from "next/cache";
import { tripCostInput, type TripCostForm } from "@/lib/tripCost";
import { z } from "zod";
import { requireAdmin } from "@/app/admin/data";
import { boardingListSchema, reconcileBoarding } from "./boarding";
import { depositFields, refineDeposit, depositColumns } from "./deposit";

const toRupees = (paise: number | null) => Math.round((paise || 0) / 100);

export type TrekDetail = {
  slug: string;
  title: string;
  status: string;
  summary: string;
  overview: string;
  heroImage: string;
  price: number;
  difficulty: string;
  group: string;
  tags: string[];
  badge: string;
  facts: { region: string; location: string; state: string; durationDays: string; altitude: string; baseCamp: string; bestSeason: string; groupSize: string; suitableAge: string; accommodation: string; fitnessCriteria: string };
  notToMiss: string[];
  notes: string[];
  brochureUrl: string;
  inclusions: string[];
  exclusions: string[];
  packages: { name: string; price: number; inclusions: string[]; ctaLabel: string }[];
  itinerary: { day_no: number; title: string; description: string }[];
  faqs: { question: string; answer: string }[];
  gallery: { imageUrl: string; caption: string }[];
  boarding: { name: string; subtext: string; price: number }[];
  boardingDisclaimer: string;
  departures: number;
};

// Read-only full trek detail for the admin "View details" modal. Service-role
// read behind requireAdmin() (same gate/pattern as the edit loader).
export async function getTrekDetail(
  slug: string,
): Promise<{ ok: true; detail: TrekDetail } | { ok: false; error: string }> {
  const { admin } = await requireAdmin();
  const { data: t } = await admin
    .from("treks")
    .select("id,slug,title,summary,overview,hero_image,base_price,difficulty,status,group,tags,badge,region,location,state,duration_days,altitude,base_camp,best_season,group_size,suitable_age,accommodation,fitness_criteria,not_to_miss,notes,brochure_url,boarding_disclaimer")
    .eq("slug", slug).is("deleted_at", null).maybeSingle();
  if (!t) return { ok: false, error: "Trek not found." };

  const [inc, exc, pkgs, iti, faq, gal, deps, brd] = await Promise.all([
    admin.from("inclusions").select("text").eq("trek_id", t.id).order("sort"),
    admin.from("exclusions").select("text").eq("trek_id", t.id).order("sort"),
    admin.from("pricing_packages").select("name,price,inclusions,cta_label").eq("trek_id", t.id).order("sort"),
    admin.from("itinerary_days").select("day_no,title,description").eq("trek_id", t.id).order("day_no"),
    admin.from("trek_faqs").select("question,answer").eq("trek_id", t.id).order("sort"),
    admin.from("trek_gallery").select("image_url,caption").eq("trek_id", t.id).order("sort_order"),
    admin.from("trek_departures").select("id", { count: "exact", head: true }).eq("trek_id", t.id).neq("status", "cancelled"),
    admin.from("trek_boarding_locations").select("name,subtext,price").eq("trek_id", t.id).order("position"),
  ]);

  return {
    ok: true,
    detail: {
      slug: t.slug,
      title: t.title ?? "",
      status: t.status ?? "draft",
      summary: t.summary ?? "",
      overview: t.overview ?? "",
      heroImage: t.hero_image ?? "",
      price: toRupees(t.base_price),
      difficulty: t.difficulty ?? "—",
      group: t.group ?? "—",
      tags: t.tags ?? [],
      badge: t.badge ?? "",
      facts: {
        region: t.region ?? "", location: t.location ?? "", state: t.state ?? "",
        durationDays: t.duration_days != null ? String(t.duration_days) : "", altitude: t.altitude ?? "",
        baseCamp: t.base_camp ?? "", bestSeason: t.best_season ?? "", groupSize: t.group_size ?? "",
        suitableAge: t.suitable_age ?? "", accommodation: t.accommodation ?? "", fitnessCriteria: t.fitness_criteria ?? "",
      },
      notToMiss: t.not_to_miss ?? [],
      notes: t.notes ?? [],
      brochureUrl: t.brochure_url ?? "",
      inclusions: (inc.data ?? []).map((r) => r.text),
      exclusions: (exc.data ?? []).map((r) => r.text),
      packages: (pkgs.data ?? []).map((p) => ({ name: p.name ?? "", price: toRupees(p.price), inclusions: p.inclusions ?? [], ctaLabel: p.cta_label ?? "Book Now" })),
      itinerary: (iti.data ?? []).map((d) => ({ day_no: d.day_no, title: d.title ?? "", description: d.description ?? "" })),
      faqs: (faq.data ?? []).map((q) => ({ question: q.question ?? "", answer: q.answer ?? "" })),
      gallery: (gal.data ?? []).map((g) => ({ imageUrl: g.image_url ?? "", caption: g.caption ?? "" })),
      boarding: (brd.data ?? []).map((b) => ({ name: b.name ?? "", subtext: b.subtext ?? "", price: toRupees(b.price) })),
      boardingDisclaimer: t.boarding_disclaimer ?? "",
      departures: deps.count ?? 0,
    },
  };
}

// Row-level edit only (basics / listing / facts / status). Child content
// (itinerary, inclusions, packages, dates) is managed via its own flows.
const rowSchema = z.object({
  title: z.string().trim().min(1, "Title required").max(160),
  summary: z.string().trim().min(1, "Summary required").max(500),
  overview: z.string().trim().min(1, "Overview required"),
  hero_image: z.string().trim().min(1, "Hero image required"),
  hero_slides: z.array(z.string().trim().min(1)).optional(),
  base_price: z.coerce.number().min(0).max(10_000_000), // ₹
  apply_base_price_to_departures: z.boolean().default(false),
  difficulty: z.enum(["beginner", "moderate", "difficult"]).nullable(),
  status: z.enum(["draft", "published"]),
  group: z.enum(["sahyadri", "himalayan", "central", "backpacking", "near-nagpur"]).optional().or(z.literal("")),
  tags: z.array(z.string().trim().min(1)).default([]),
  badge: z.string().trim().max(60).optional().or(z.literal("")),
  region: z.string().trim().max(120).optional().or(z.literal("")),
  location: z.string().trim().max(160).optional().or(z.literal("")),
  state: z.string().trim().max(120).optional().or(z.literal("")),
  duration_days: z.coerce.number().int().min(0).max(60).optional(),
  altitude: z.string().trim().max(120).optional().or(z.literal("")),
  base_camp: z.string().trim().max(160).optional().or(z.literal("")),
  best_season: z.string().trim().max(120).optional().or(z.literal("")),
  group_size: z.string().trim().max(120).optional().or(z.literal("")),
  featured: z.boolean().default(false),
  // Trek-detail extras shown on the public page (migration 0027).
  brochure_url: z.string().trim().max(500).optional().or(z.literal("")),
  suitable_age: z.string().trim().max(120).optional().or(z.literal("")),
  accommodation: z.string().trim().max(200).optional().or(z.literal("")),
  fitness_criteria: z.string().trim().max(500).optional().or(z.literal("")),
  not_to_miss: z.array(z.string().trim().min(1)).default([]),
  notes: z.array(z.string().trim().min(1)).default([]),
  // Child content (reconciled = delete + reinsert on save).
  inclusions: z.array(z.string().trim().min(1)).default([]),
  exclusions: z.array(z.string().trim().min(1)).default([]),
  packages: z.array(z.object({
    name: z.string().trim().min(1),
    price: z.coerce.number().min(0).max(10_000_000),
    inclusions: z.array(z.string().trim().min(1)).default([]),
    cta_label: z.string().trim().min(1).default("Book Now"),
  })).default([]),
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
  // Boarding locations (migration 0029): max 4, priced per traveller.
  boarding: boardingListSchema,
  boarding_disclaimer: z.string().trim().max(1000).optional().or(z.literal("")),
  // Deposit config (migration 0030): percent => whole 1-100, flat => rupees (stored as paise).
  ...depositFields,
}).superRefine(refineDeposit);

type Result = { ok: true; slug: string } | { ok: false; error: string };
const blank = (v: string | undefined) => (v && v.trim() ? v.trim() : null);
const toPaise = (r: number) => Math.round(r * 100);

const revalidateTrek = (slug: string) => revalidatePublicTrek(slug);

export async function updateTrek(slug: string, raw: unknown): Promise<Result> {
  const { admin } = await requireAdmin();
  const parsed = rowSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid input." };
  const t = parsed.data;

  const { data: trek, error } = await admin.from("treks").update({
    title: t.title,
    summary: t.summary,
    overview: t.overview,
    hero_image: t.hero_image,
    ...(t.hero_slides !== undefined && { hero_slides: t.hero_slides }),
    ...(!t.apply_base_price_to_departures && { base_price: toPaise(t.base_price) }),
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
  }).eq("slug", slug).select("id").single();

  if (error || !trek) { console.error("[updateTrek]", error?.message); return { ok: false, error: "Could not save the trek." }; }

  // Reconcile child content: clear then reinsert from the submitted arrays.
  const id = trek.id;
  if (t.apply_base_price_to_departures) {
    const { error: pricingError } = await admin.rpc("apply_trek_base_price", {
      _trek_id: id,
      _base_price: toPaise(t.base_price),
    });
    if (pricingError) {
      console.error("[updateTrek] apply base price:", pricingError.message);
      revalidateTrek(slug);
      return { ok: false, error: "Could not apply the base price to upcoming departures. Try saving again." };
    }
  }
  await Promise.all([
    admin.from("inclusions").delete().eq("trek_id", id),
    admin.from("exclusions").delete().eq("trek_id", id),
    admin.from("pricing_packages").delete().eq("trek_id", id),
    admin.from("itinerary_days").delete().eq("trek_id", id),
    admin.from("trek_faqs").delete().eq("trek_id", id),
    admin.from("trek_gallery").delete().eq("trek_id", id),
  ]);
  const jobs = [];
  if (t.inclusions.length) jobs.push(admin.from("inclusions").insert(t.inclusions.map((text, sort) => ({ trek_id: id, text, sort }))));
  if (t.exclusions.length) jobs.push(admin.from("exclusions").insert(t.exclusions.map((text, sort) => ({ trek_id: id, text, sort }))));
  if (t.packages.length) jobs.push(admin.from("pricing_packages").insert(
    t.packages.map((p, sort) => ({ trek_id: id, name: p.name, price: toPaise(p.price), inclusions: p.inclusions, cta_label: p.cta_label, sort })),
  ));
  if (t.itinerary.length) jobs.push(admin.from("itinerary_days").insert(
    t.itinerary.map((d) => ({
      trek_id: id, day_no: d.day_no, title: d.title, description: blank(d.description), image: saveItineraryPhotos(d.image),
      trek_distance: blank(d.trek_distance), trek_duration: blank(d.trek_duration),
      drive_distance: blank(d.drive_distance), drive_duration: blank(d.drive_duration),
      altitude_gain: blank(d.altitude_gain), altitude_loss: blank(d.altitude_loss), meals: blank(d.meals),
    })),
  ));
  if (t.faqs.length) jobs.push(admin.from("trek_faqs").insert(
    t.faqs.map((q, sort) => ({ trek_id: id, question: q.question, answer: q.answer, sort })),
  ));
  if (t.gallery.length) jobs.push(admin.from("trek_gallery").insert(
    t.gallery.map((g, sort_order) => ({ trek_id: id, image_url: g.image_url, caption: blank(g.caption), sort_order })),
  ));
  const results = await Promise.all(jobs);
  for (const r of results) if (r.error) console.error("[updateTrek] child insert:", r.error.message);
  // Boarding is reconciled by id (not delete-all) so existing bookings keep their link.
  await reconcileBoarding(admin, id, t.boarding);

  revalidateTrek(slug);
  return { ok: true, slug };
}

// Soft delete — removes it from every surface without dropping the row.
export async function deleteTrek(slug: string): Promise<Result> {
  const { admin } = await requireAdmin();
  const { error } = await admin.from("treks").update({ deleted_at: new Date().toISOString() }).eq("slug", slug);
  if (error) { console.error("[deleteTrek]", error.message); return { ok: false, error: "Could not delete the trek." }; }
  revalidateTrek(slug);
  return { ok: true, slug };
}

export async function saveTripCost(slug: string, raw: unknown): Promise<{ ok: true; addons: TripCostForm["addons"] } | { ok: false; error: string }> {
  const { admin } = await requireAdmin();
  const parsed = tripCostInput.safeParse(raw);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  const { rooms, notes, addons, selection, gst } = parsed.data;
  const { data: current, error: readError } = await admin.from("treks").select("trip_cost").eq("slug", slug).is("deleted_at", null).single();
  if (readError || !current) return { ok: false, error: "Could not load the existing trek pricing." };
  const { data, error } = await admin.rpc("save_trek_trip_cost", {
    _slug: slug,
    _cost: { ...current.trip_cost, rooms, notes, selection, gst_percent: gst },
    _addons: addons,
  });
  if (error) {
    console.error("[saveTripCost]", error.message);
    return { ok: false, error: "Could not save trip cost and add-ons. Reload the trek and try again." };
  }
  revalidateTrek(slug);
  revalidatePath(`/admin/treks/${slug}/edit`);
  return {
    ok: true,
    addons: (data as { id: string; name: string; price: number }[]).map((addon) => ({
      ...addon, price: String(addon.price / 100),
    })),
  };
}
