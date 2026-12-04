/* Server side: the shop's name and logo for layouts and page titles.
   Asked from Odoo (/369mart/brand) and kept for 5 seconds, so a change saved
   in Settings shows almost at once; never throws -
   Odoo not reachable or the route not there yet = "369 Mart" and the logos
   the site ships with. The browser side is lib/brandClient.jsx. */
import { BRAND_FALLBACK, mergeBrand } from "@/lib/brandData.mjs";

export { BRAND_FALLBACK, mergeBrand };

export async function getBrand() {
  const url = (process.env.ODOO_URL || "").trim().replace(/\/$/, "");
  if (!url) return { ...BRAND_FALLBACK };
  try {
    const db = (process.env.ODOO_DB || "").trim();
    const r = await fetch(url + "/369mart/brand", {
      headers: { Accept: "application/json", ...(db ? { "X-Odoo-Database": db } : {}) },
      next: { revalidate: 5 },
      signal: AbortSignal.timeout(3000),
    });
    if (!r.ok) return { ...BRAND_FALLBACK };
    return mergeBrand(await r.json());
  } catch (e) {
    return { ...BRAND_FALLBACK };
  }
}
