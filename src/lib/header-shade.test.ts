import assert from "node:assert/strict";
import { test } from "node:test";

import { isHeaderSolid } from "@/lib/header-shade";

const page = { width: 1280, scrollY: 0, hash: "", heroBottom: 460, titleTop: 236 };

test("over a photo or a painted top the header is see-through until the title comes up to it", () => {
  assert.equal(isHeaderSolid(page), false);
  assert.equal(isHeaderSolid({ ...page, scrollY: 131, heroBottom: 329, titleTop: 105 }), false);
  assert.equal(isHeaderSolid({ ...page, scrollY: 132, heroBottom: 328, titleTop: 104 }), true);
  // A title scrolled far past stays behind a dark header.
  assert.equal(isHeaderSolid({ ...page, scrollY: 400, heroBottom: 60, titleTop: -164 }), true);
});

test("on a phone the lower logo gives a smaller room", () => {
  const phone = { ...page, width: 375, scrollY: 100 };
  assert.equal(isHeaderSolid({ ...phone, titleTop: 97 }), false);
  assert.equal(isHeaderSolid({ ...phone, titleTop: 96 }), true);
});

test("the end of the top part darkens it as before, also on a page whose title stands elsewhere", () => {
  assert.equal(isHeaderSolid({ ...page, scrollY: 380, heroBottom: 80, titleTop: null }), true);
  assert.equal(isHeaderSolid({ ...page, scrollY: 379, heroBottom: 81, titleTop: null }), false);
  assert.equal(isHeaderSolid({ ...page, width: 375, scrollY: 1, heroBottom: 76, titleTop: null }), true);
});

test("a page that is not scrolled keeps its header see-through however high its title stands", () => {
  assert.equal(isHeaderSolid({ ...page, titleTop: 90 }), false);
});

test("a page without a top part darkens once it is scrolled or opened at an anchor", () => {
  const plain = { ...page, heroBottom: null, titleTop: 200 };
  assert.equal(isHeaderSolid({ ...plain, scrollY: 24 }), false);
  assert.equal(isHeaderSolid({ ...plain, scrollY: 25 }), true);
  assert.equal(isHeaderSolid({ ...plain, hash: "#kontakti" }), true);
});
