/* The shop's name and logo, as one setting (Odoo: /369mart/brand). Pure, so
   the server, the browser and the unit test share it. Anything missing or
   wrong in Odoo's answer falls back to the name and pictures the site ships
   with, so the shop never shows an empty name. */
export const BRAND_FALLBACK = Object.freeze({
  name: "369 Mart",
  logo: "/369mart/logo",
  logoDark: "/369mart/logo-dark",
  version: "0",
});

const text = (v) => (typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "");

export function mergeBrand(raw) {
  const r = raw && typeof raw === "object" ? raw : {};
  return {
    name: text(r.name).slice(0, 80) || BRAND_FALLBACK.name,
    logo: text(r.logo) || BRAND_FALLBACK.logo,
    logoDark: text(r.logoDark) || BRAND_FALLBACK.logoDark,
    version: text(r.version) || BRAND_FALLBACK.version,
  };
}

/* A picture address with the brand's version on it, so a new logo shows at
   once instead of waiting out the browser's cache. */
export function withVersion(src, version) {
  if (!version || version === "0") return src;
  return src + (src.includes("?") ? "&" : "?") + "v=" + encodeURIComponent(version);
}
