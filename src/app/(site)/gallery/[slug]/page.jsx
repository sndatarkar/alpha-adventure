import { cacheTemplatePhotos } from "@/lib/cachedPhoto";
import fs from "fs";
import path from "path";
import { notFound } from "next/navigation";
import GalleryDetailScripts from "@/components/GalleryDetailScripts";
import { SEASONS } from "@/data/gallery-details";
import { galleryDetailHtml } from "@/lib/galleryDetailHtml";
import { getGalleryAlbum } from "@/lib/galleryListing";

export const revalidate = 300;
// Empty list = nothing prebuilt at deploy, but each slug is rendered once on
// first visit and then served from cache (ISR) until revalidate/admin edits.
// Without this the route renders on every request.
export async function generateStaticParams() {
  return [];
}

const galleryDetailInit = fs.readFileSync(
  path.join(process.cwd(), "src/data/gallery-detail-init.js"),
  "utf8",
);

export async function generateMetadata(props) {
  const params = await props.params;
  const album = await getGalleryAlbum(params.slug);
  if (!album) return { title: "Gallery - Alpha Adventures" };
  return {
    title: `${album.title} Photo Gallery - Alpha Adventures`,
    description: `Explore ${album.title} through every season. Stunning photography of summer, monsoon, winter and spring adventures.`,
  };
}

export default async function GalleryDetailPage(props) {
  const params = await props.params;
  const album = await getGalleryAlbum(params.slug);
  if (!album) notFound();

  const seasons = album.seasonPhotos === null ? SEASONS : SEASONS.map((season) => ({
    ...season,
    images: album.seasonPhotos[season.id] ?? [],
  }));
  const page = { slug: album.slug, title: album.title, hero: album.hero, heroAlt: album.hero_alt, seasons };
  return (
    <>
      <div suppressHydrationWarning dangerouslySetInnerHTML={{ __html: cacheTemplatePhotos(galleryDetailHtml(page)) }} />
      <GalleryDetailScripts initCode={galleryDetailInit} />
    </>
  );
}
