import assert from "node:assert/strict";
import { test } from "node:test";

import { load } from "cheerio";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { MoveButtons } from "./move-buttons";

// The arrows of every ordered list of the admin.

const arrows = (isFirst: boolean, isLast: boolean) => {
  const $ = load(renderToStaticMarkup(createElement(MoveButtons, { label: "Paraugs", isFirst, isLast, onMove: () => {} })));
  return $("button").map((_, button) => ({ hidden: $(button).hasClass("invisible"), disabled: $(button).is("[disabled]") })).get();
};

test("a list of one has nothing to move: no arrows at all", () => {
  assert.deepEqual(arrows(true, true), []);
});

test("at an end of the list the impossible arrow keeps its space unseen", () => {
  const shown = { hidden: false, disabled: false };
  const unseen = { hidden: true, disabled: true };
  assert.deepEqual(arrows(true, false), [unseen, shown]);
  assert.deepEqual(arrows(false, true), [shown, unseen]);
  assert.deepEqual(arrows(false, false), [shown, shown]);
});
