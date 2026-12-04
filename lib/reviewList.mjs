/* The product page's review list: which address to ask, and how to merge
   pages. Pure, so it is tested without a browser (tests/unit/reviewList.test.mjs). */

export const REVIEW_SORTS = [
  { value: "helpful", label: "Most helpful" },
  { value: "newest", label: "Newest" },
  { value: "highest", label: "Highest rating" },
  { value: "lowest", label: "Lowest rating" },
];

export const NO_FILTER = { stars: 0, media: false, verified: false, tag: "" };

/* "/reviews/product/12?sort=newest&stars=5&page=2" - only what is set. */
export function reviewQuery(productId, { sort = "helpful", stars = 0, media = false, verified = false, tag = "", page = 1 } = {}) {
  const q = new URLSearchParams();
  if (sort && sort !== "helpful") q.set("sort", sort);
  if (stars >= 1 && stars <= 5) q.set("stars", String(stars));
  if (media) q.set("media", "1");
  if (verified) q.set("verified", "1");
  if (tag) q.set("tag", tag);
  if (page > 1) q.set("page", String(page));
  const s = q.toString();
  return `/reviews/product/${encodeURIComponent(productId)}${s ? "?" + s : ""}`;
}

export const isFiltered = (f) => !!(f && (f.stars || f.media || f.verified || f.tag));

/* A later page appended to what is shown, without showing one review twice. */
export function mergePages(shown, next) {
  const seen = new Set((shown || []).map((r) => r.id));
  return [...(shown || []), ...(next || []).filter((r) => !seen.has(r.id))];
}

/* Tapping the active choice clears it; tapping another sets it. */
export const toggleStars = (f, n) => ({ ...f, stars: f.stars === n ? 0 : n });
export const toggleTag = (f, tag) => ({ ...f, tag: f.tag === tag ? "" : tag });
