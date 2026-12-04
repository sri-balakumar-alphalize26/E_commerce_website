"use client";
/* Browser side of the shop's name and logo. The layout reads it on the server
   (lib/brand.js) and hands it in here, so the first paint already has the
   right name - no flash of "369 Mart". Outside the provider: the fallback. */
import { createContext, useContext } from "react";
import { BRAND_FALLBACK, mergeBrand } from "@/lib/brandData.mjs";

const BrandContext = createContext(BRAND_FALLBACK);

export function BrandProvider({ brand, children }) {
  return <BrandContext.Provider value={mergeBrand(brand)}>{children}</BrandContext.Provider>;
}

export function useBrand() {
  return useContext(BrandContext);
}
