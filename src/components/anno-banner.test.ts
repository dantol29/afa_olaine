import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { load } from "cheerio";

import { AnnoBanner } from "./anno-banner";

// The homepage's league block draws it above the table, and alone when there is no table.
test("the homepage banner says Anno 2013 on its own", () => {
  const $ = load(renderToStaticMarkup(createElement(AnnoBanner)));
  assert.equal($("p").text().replace(/\s+/g, " ").trim(), "Anno 2013");
});
