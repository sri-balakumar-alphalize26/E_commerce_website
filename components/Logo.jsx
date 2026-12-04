"use client";
/* The shop's logo, one picture for every place that shows it. The name and
   logo come from one setting (Odoo: /369mart/brand, via useBrand()); the
   version on the address makes a newly uploaded logo show at once. The clear
   (transparent) copy sits straight on a white header; on a dark background it
   goes on a white chip (`.brand-chip`), because "MART" is navy and would vanish.
   Its size comes from the CSS of the place it sits in - set a height there. */
import { useBrand } from "@/lib/brandClient";
import { withVersion } from "@/lib/brandData.mjs";

/* A picture that will not load falls back once to the copy shipped with the site. */
const fallbackTo = (src) => (e) => {
  const img = e.currentTarget;
  if (img.dataset.fellBack) return;
  img.dataset.fellBack = "1";
  img.src = src;
};

export default function Logo({ className = "", onDark = false }) {
  const brand = useBrand();
  /* On a dark or coloured ground: the dark-background copy uploaded in the
     console (/369mart/logo-dark); with none, the copy with the faint haze
     around the picture taken out, so its white outline follows the logo and
     never shows a box. */
  if (onDark) {
    return <img className={"brand-logo brand-logo-dark " + className} src={withVersion("/369mart/logo-dark", brand.version)} alt={brand.name} width="322" height="164" onError={fallbackTo("/brand/369mart-logo-onblue.png")} />;
  }
  /* /369mart/logo is the logo uploaded in the console (Settings > Store), the
     same one the WhatsApp and payment pages show; with none uploaded it hands
     back the clear copy that ships with the site. */
  return <img className={"brand-logo " + className} src={withVersion("/369mart/logo", brand.version)} alt={brand.name} width="332" height="176" onError={fallbackTo("/brand/369mart-logo-clear.png")} />;
}
