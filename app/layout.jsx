import "./globals.css";
/* Inter is self-hosted from app/fonts (latin + latin-ext so ₹ renders) — no build-time font download. */

import { getBrand } from "@/lib/brand";
import { BrandProvider } from "@/lib/brandClient";
import { withVersion } from "@/lib/brandData.mjs";

/* The shop's name (Odoo: /369mart/brand) heads every tab; a page that sets its
   own title gets " · <name>" after it. The tab icon is the uploaded logo
   (/369mart/icon), the site's own icon behind it and favicon.ico last. */
export async function generateMetadata() {
  const brand = await getBrand();
  return {
    title: { default: brand.name, template: `%s · ${brand.name}` },
    description: "Computer parts and gear. In minutes, or in days.",
    icons: {
      icon: [{ url: withVersion("/369mart/icon", brand.version) }, { url: "/favicon.ico", sizes: "any" }],
      shortcut: "/favicon.ico",
    },
  };
}

export const viewport = { width: "device-width", initialScale: 1, viewportFit: "cover", themeColor: "#ffffff" };

/* The image server (IMAGE_SERVER_URL in .env.local), when there is one: the
   browser starts connecting to it while the page loads, so the first product
   picture on a phone does not wait for that. Not set = nothing added. */
function imageHost() {
  try {
    const u = new URL(process.env.IMAGE_SERVER_URL || "");
    return u.protocol === "https:" || u.protocol === "http:" ? u.origin : "";
  } catch {
    return "";
  }
}

export default async function RootLayout({ children }) {
  const brand = await getBrand();
  const host = imageHost();
  return (
    <html lang="en">
      {host ? (
        <head>
          <link rel="preconnect" href={host} />
          <link rel="dns-prefetch" href={host} />
        </head>
      ) : null}
      <body><BrandProvider brand={brand}>{children}</BrandProvider></body>
    </html>
  );
}
