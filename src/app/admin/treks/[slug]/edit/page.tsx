import { notFound } from "next/navigation";
import { requireAdmin } from "@/app/admin/data";
import { readTripCost, type StoredTripCost } from "@/lib/tripCost";
import TrekEditForm from "../../TrekEditForm";

export const metadata = { title: "Edit trek", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function EditTrekPage(props: { params: Promise<{ slug: string }> }) {
  const params = await props.params;
  const { admin } = await requireAdmin();
  const { data: t } = await admin
    .from("treks")
    .select("id,slug,title,summary,overview,hero_image,base_price,difficulty,status,group,tags,badge,region,location,state,duration_days,altitude,base_camp,best_season,group_size,featured,brochure_url,suitable_age,accommodation,fitness_criteria,not_to_miss,notes,boarding_disclaimer,deposit_type,deposit_value,balance_due_offset_days")
    .eq("slug", params.slug)
    .is("deleted_at", null)
    .maybeSingle();
  if (!t) notFound();

  const [inc, exc, pkgs, iti, faq, gal, brd, heroSlides, tripCost, addons] = await Promise.all([
    admin.from("inclusions").select("text").eq("trek_id", t.id).order("sort"),
    admin.from("exclusions").select("text").eq("trek_id", t.id).order("sort"),
    admin.from("pricing_packages").select("name,price,inclusions,cta_label").eq("trek_id", t.id).order("sort"),
    admin.from("itinerary_days").select("day_no,title,description,image,trek_distance,trek_duration,drive_distance,drive_duration,altitude_gain,altitude_loss,meals").eq("trek_id", t.id).order("day_no"),
    admin.from("trek_faqs").select("question,answer").eq("trek_id", t.id).order("sort"),
    admin.from("trek_gallery").select("image_url,caption").eq("trek_id", t.id).order("sort_order"),
    admin.from("trek_boarding_locations").select("id,name,subtext,price").eq("trek_id", t.id).order("position"),
    admin.from("treks").select("hero_slides").eq("id", t.id).maybeSingle(),
    admin.from("treks").select("trip_cost").eq("id", t.id).single(),
    admin.from("trek_addons").select("id,name,price").eq("trek_id", t.id).eq("active", true).order("position").order("id"),
  ]);
  const cost = readTripCost(tripCost.data?.trip_cost as StoredTripCost | null);
  const priceInput = (paise: number | null) => paise === null ? "" : String(paise / 100);

  const initial = {
    slug: t.slug,
    tripCost: tripCost.error || addons.error ? null : {
      rates: {
        triple: { selling: priceInput(cost.rates.triple.selling), discounted: priceInput(cost.rates.triple.discounted) },
        double: { selling: priceInput(cost.rates.double.selling), discounted: priceInput(cost.rates.double.discounted) },
        single: { selling: priceInput(cost.rates.single.selling), discounted: priceInput(cost.rates.single.discounted) },
      },
      notes: cost.notes,
      selection: cost.selection,
      addons: (addons.data ?? []).map((addon) => ({ ...addon, price: priceInput(addon.price) })),
    },
    title: t.title ?? "",
    summary: t.summary ?? "",
    overview: t.overview ?? "",
    hero_image: t.hero_image ?? "",
    hero_slides: heroSlides.error ? undefined : (heroSlides.data?.hero_slides ?? null) as string[] | null,
    price: String(Math.round((t.base_price ?? 0) / 100)),
    difficulty: t.difficulty ?? "",
    status: t.status ?? "draft",
    group: t.group ?? "sahyadri",
    tags: (t.tags ?? []).join(", "),
    badge: t.badge ?? "",
    region: t.region ?? "",
    location: t.location ?? "",
    state: t.state ?? "",
    duration_days: t.duration_days != null ? String(t.duration_days) : "",
    altitude: t.altitude ?? "",
    base_camp: t.base_camp ?? "",
    best_season: t.best_season ?? "",
    group_size: t.group_size ?? "",
    featured: !!t.featured,
    brochure_url: t.brochure_url ?? "",
    suitable_age: t.suitable_age ?? "",
    accommodation: t.accommodation ?? "",
    fitness_criteria: t.fitness_criteria ?? "",
    not_to_miss: t.not_to_miss ?? [],
    notes: t.notes ?? [],
    inclusions: (inc.data ?? []).map((r) => r.text),
    exclusions: (exc.data ?? []).map((r) => r.text),
    packages: (pkgs.data ?? []).map((p) => ({
      name: p.name ?? "",
      price: String(Math.round((p.price ?? 0) / 100)),
      inclusions: (p.inclusions ?? []).join("\n"),
      cta_label: p.cta_label ?? "Book Now",
    })),
    itinerary: (iti.data ?? []).map((d) => ({
      day_no: d.day_no,
      title: d.title ?? "",
      description: d.description ?? "",
      image: d.image ?? "",
      trek_distance: d.trek_distance ?? "",
      trek_duration: d.trek_duration ?? "",
      drive_distance: d.drive_distance ?? "",
      drive_duration: d.drive_duration ?? "",
      altitude_gain: d.altitude_gain ?? "",
      altitude_loss: d.altitude_loss ?? "",
      meals: d.meals ?? "",
    })),
    faqs: (faq.data ?? []).map((q) => ({ question: q.question ?? "", answer: q.answer ?? "" })),
    gallery: (gal.data ?? []).map((g) => ({ image_url: g.image_url ?? "", caption: g.caption ?? "" })),
    boarding: (brd.data ?? []).map((b) => ({ id: b.id as string, name: b.name ?? "", subtext: b.subtext ?? "", price: String(Math.round((b.price ?? 0) / 100)) })),
    boarding_disclaimer: t.boarding_disclaimer ?? "",
    // percent => whole number; flat => paise shown as rupees
    deposit: {
      type: (t.deposit_type ?? "none") as "none" | "percent" | "flat",
      value: t.deposit_type === "flat" ? String(Math.round((t.deposit_value ?? 0) / 100)) : t.deposit_type === "percent" ? String(t.deposit_value ?? 0) : "",
      offset: String(t.balance_due_offset_days ?? 2),
    },
  };
  return (
    <div className="min-h-screen bg-page text-ink">
      <TrekEditForm initial={initial} />
    </div>
  );
}
