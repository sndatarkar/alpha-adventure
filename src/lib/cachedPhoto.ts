import paths from "./mediaPaths.json";

const hosted: Record<string, string> = paths;

export function hostedPhoto(src: string) {
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, "");
  const prefix = base + "/storage/v1/object/public/media/";
  if (!base || !src?.startsWith(prefix)) return src;
  const key = src.slice(prefix.length);
  return Object.hasOwn(hosted, key) ? hosted[key] : src;
}

/** Use one shared Next.js variant for UUID uploads in legacy templates. */
export function cachedPhoto(src: string) {
  const local = hostedPhoto(src);
  if (local !== src) return local;
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, "");
  const prefix = base + "/storage/v1/object/public/media/";
  if (!base || !src?.startsWith(prefix) ||
      !/^[a-z0-9_/-]+\.(jpe?g|png|webp|avif)$/i.test(src.slice(prefix.length))) return src;
  return "/_next/image?url=" + encodeURIComponent(src) + "&w=1200&q=75";
}

export function cacheTemplatePhotos(html: string) {
  return html.replace(/(<img\b[^>]*?\ssrc=")(https:\/\/[^"]+)"/gi,
    (_, start, src) => start + cachedPhoto(src) + '"');
}
