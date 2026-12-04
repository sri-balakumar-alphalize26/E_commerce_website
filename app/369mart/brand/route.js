/* The shop's name and logo addresses, one setting in Odoo (/369mart/brand).
   Odoo not reachable or not answering: "369 Mart" and the site's own logos. */
import { odooRaw } from "@/lib/odoo";
import { BRAND_FALLBACK, mergeBrand } from "@/lib/brandData.mjs";

export const dynamic = "force-dynamic";

export async function GET() {
  let brand = { ...BRAND_FALLBACK };
  const r = await odooRaw("/369mart/brand");
  if (r && r.ok) {
    try { brand = mergeBrand(await r.json()); } catch (e) { /* fallback */ }
  }
  return Response.json(brand, { headers: { "cache-control": "public, max-age=5" } });
}
