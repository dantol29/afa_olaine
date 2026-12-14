import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { keepNumberWithName } from "@/lib/game-title-wrap";

const NBSP = " ";

describe("keepNumberWithName", () => {
  test("glues a number after a dash to the name before it, for both teams", () => {
    assert.equal(
      keepNumberWithName("Rīgas Futbola skola - 1 — AFA Olaine - 1"),
      `Rīgas Futbola skola${NBSP}-${NBSP}1 — AFA Olaine${NBSP}-${NBSP}1`,
    );
  });

  test("glues a plain trailing number", () => {
    assert.equal(keepNumberWithName("FK Tukums — AFA Olaine 2"), `FK Tukums — AFA Olaine${NBSP}2`);
  });

  test("leaves a number inside a name alone", () => {
    assert.equal(keepNumberWithName("FK Tukums 2000 Academy — AFA Olaine"), "FK Tukums 2000 Academy — AFA Olaine");
  });

  test("leaves a title without a number unchanged", () => {
    assert.equal(keepNumberWithName("Viola — AFA Olaine Black"), "Viola — AFA Olaine Black");
  });
});
