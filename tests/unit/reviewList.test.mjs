/* The product page's review list helpers. No browser:  npm run test:unit */
import test from "node:test";
import assert from "node:assert/strict";
import { NO_FILTER, isFiltered, mergePages, reviewQuery, toggleStars, toggleTag } from "../../lib/reviewList.mjs";

test("the default asks for the first page, most helpful first", () => {
  assert.equal(reviewQuery(12), "/reviews/product/12");
  assert.equal(reviewQuery(12, { sort: "helpful", page: 1 }), "/reviews/product/12");
});

test("only the filters that are on go in the address", () => {
  assert.equal(reviewQuery("12", { sort: "newest", stars: 5, media: true, verified: true, tag: "Well packed", page: 2 }),
    "/reviews/product/12?sort=newest&stars=5&media=1&verified=1&tag=Well+packed&page=2");
  assert.equal(reviewQuery(3, { stars: 9 }), "/reviews/product/3");
});

test("filters on or off", () => {
  assert.equal(isFiltered(NO_FILTER), false);
  assert.equal(isFiltered({ ...NO_FILTER, media: true }), true);
});

test("a later page adds only new reviews", () => {
  assert.deepEqual(mergePages([{ id: 1 }, { id: 2 }], [{ id: 2 }, { id: 3 }]).map((r) => r.id), [1, 2, 3]);
  assert.deepEqual(mergePages(null, [{ id: 4 }]).map((r) => r.id), [4]);
});

test("tapping the active star or tag clears it", () => {
  const f = toggleStars(NO_FILTER, 4);
  assert.equal(f.stars, 4);
  assert.equal(toggleStars(f, 4).stars, 0);
  assert.equal(toggleStars(f, 2).stars, 2);
  assert.equal(toggleTag(toggleTag(NO_FILTER, "Fresh"), "Fresh").tag, "");
});
