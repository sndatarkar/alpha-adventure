import "./globals.css";
import ErrorNotification from "@/components/ErrorNotification";
import { Poppins } from "next/font/google";
import { site } from "@/data/site";
import { SITE_URL } from "@/lib/seo";

// Root layout is intentionally minimal: <html>/<body> + Tailwind (globals.css)
// + global metadata, nothing else. The legacy jQuery/Bootstrap/GSAP template
// (13 vendor stylesheets + its scripts + site chrome) lives in the (site) route
// group's layout so the Tailwind-only trees that sit directly under app/
// — login, signup, forgot/reset-password, verify-email, admin — don't pay the
// render-blocking cost of CSS they never use (audit §3.5). URLs are unchanged:
// route groups are URL-transparent.
// Self-hosted Poppins (next/font): every stylesheet asks for "Poppins" via
// --font-poppins but nothing ever loaded it. Exposed as that same variable so
// legacy style.css and Tailwind's font-sans both pick it up. display:swap =
// text paints immediately in the metric-matched fallback.
const poppins = Poppins({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800"],
  display: "swap",
  variable: "--font-poppins",
});

export const metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: `${site.name} — ${site.tagline}`,
    template: `%s | ${site.name}`,
  },
  description: site.description,
  alternates: { canonical: "/" },
  openGraph: {
    type: "website",
    siteName: site.name,
    title: `${site.name} — ${site.tagline}`,
    description: site.description,
    url: SITE_URL,
  },
};

export const viewport = {
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }) {
  return (
    <html lang="en" className={poppins.variable}>
      <head>
        <base href="/" />
      </head>
      {/* tt-magic-cursor is inert without style.css (which only (site) loads). */}
      <body className="tt-magic-cursor">{children}<ErrorNotification /></body>
    </html>
  );
}
