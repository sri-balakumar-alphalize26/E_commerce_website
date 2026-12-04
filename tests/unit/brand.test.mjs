/* The shop's name and logo fallback. No browser:  npm run test:unit */
import test from "node:test";
import assert from "node:assert/strict";
import { BRAND_FALLBACK, mergeBrand, withVersion } from "../../lib/brandData.mjs";

test("nothing from Odoo: the site's own name and logos", () => {
  assert.deepEqual(mergeBrand(null), BRAND_FALLBACK);
  assert.deepEqual(mergeBrand("oops"), BRAND_FALLBACK);
});

test("Odoo's answer wins, blanks fall back", () => {
  const b = mergeBrand({ name: "  Acme Shop ", logo: "", logoDark: null, version: 42 });
  assert.equal(b.name, "Acme Shop");
  assert.equal(b.logo, "/369mart/logo");
  assert.equal(b.logoDark, "/369mart/logo-dark");
  assert.equal(b.version, "42");
});

test("version goes on the picture address", () => {
  assert.equal(withVersion("/369mart/logo", "0"), "/369mart/logo");
  assert.equal(withVersion("/369mart/logo", "7"), "/369mart/logo?v=7");
  assert.equal(withVersion("/a?x=1", "7"), "/a?x=1&v=7");
});
