import assert from "node:assert/strict";
import { test } from "node:test";

import { load } from "cheerio";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { NoLoadsLine, QuietRuns } from "./run-groups";

test("quiet loads are one closed line that opens to its rows; a pause is a warning", () => {
  const $ = load(renderToStaticMarkup(createElement("ul", null,
    // eslint-disable-next-line react/no-children-prop -- a .ts test: the typed props ask for children
    createElement(QuietRuns, { summary: "Bez izmaiņām, 3 ielādes", children: createElement("li", null, "rinda") }),
    // eslint-disable-next-line react/no-children-prop
    createElement(NoLoadsLine, { children: "Ielāžu nebija" }),
  )));
  assert.equal($("ul > li").first().find("details:not([open]) > summary").text(), "Bez izmaiņām, 3 ielādes");
  assert.equal($("details ul > li").text(), "rinda");
  assert.match($("ul > li").last().text(), /Ielāžu nebija/);
});
