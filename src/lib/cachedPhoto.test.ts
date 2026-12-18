import { expect, it, vi } from "vitest";
import { cachedPhoto, cacheTemplatePhotos } from "./cachedPhoto";

it("caches public uploads and preserves links, local assets and PDFs", () => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
  try {
    const src = "https://example.supabase.co/storage/v1/object/public/media/gallery/a.jpg";
    const html = `<a href="${src}"><img src="${src}"></a>`;
    expect(cacheTemplatePhotos(html)).toBe(`<a href="${src}"><img src="/_next/image?url=${encodeURIComponent(src)}&w=1200&q=75"></a>`);
    for (const path of ["/local.jpg", src + ".pdf", src + "?v=2", src.replace("example", "other")]) {
      expect(cachedPhoto(path)).toBe(path);
    }
  } finally {
    vi.unstubAllEnvs();
  }
});

it("serves every mirrored photo locally and keeps foreign hosts unchanged", async () => {
  const { default: paths } = await import("./mediaPaths.json");
  const { readFileSync } = await import("node:fs");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
  try {
    for (const [key, path] of Object.entries(paths)) {
      const url = "https://example.supabase.co/storage/v1/object/public/media/" + key;
      expect(cachedPhoto(url)).toBe(path);
      expect(cacheTemplatePhotos(`<img src="${url}">`)).toBe(`<img src="${path}">`);
      expect(readFileSync("public" + path).toString("ascii", 8, 12)).toBe("WEBP");
      const foreign = url.replace("example", "other");
      expect(cachedPhoto(foreign)).toBe(foreign);
    }
  } finally {
    vi.unstubAllEnvs();
  }
});
