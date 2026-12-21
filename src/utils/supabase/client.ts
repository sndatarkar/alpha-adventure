"use client";
import { createBrowserClient } from "@supabase/ssr";

// Browser client — only NEXT_PUBLIC_* vars are exposed to the browser.
export function createClient() {
  const local = process.env.NODE_ENV === "development" &&
    process.env.NEXT_PUBLIC_SUPABASE_URL === "http://127.0.0.1:54321";
  return createBrowserClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    // Keep the original Supabase URL for the session cookie name shared with SSR.
    local ? { global: {
      fetch: (input, init) => {
        const url = new URL(input instanceof Request ? input.url : String(input));
        if (url.origin === "http://127.0.0.1:54321" && /^\/auth\/v1\/(token|user|logout)$/.test(url.pathname)) {
          const target = window.location.origin + url.pathname.replace("/auth/v1/", "/api/local-auth/") + url.search;
          return fetch(input instanceof Request ? new Request(target, input) : target, init);
        }
        return fetch(input, init);
      },
    }} : undefined,
  );
}
