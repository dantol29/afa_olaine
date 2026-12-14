import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { load } from "cheerio";

import { RosterEditMode, RosterEditor, type RosterRowData } from "./roster-editor";

// A team's roster opens to be read; «Labot» brings the fields and the actions that change it.

const row: RosterRowData = {
  id: 5, number: 7, position: "Aizsargs", hasLeft: true, photoUrl: null, version: "v",
  player: { id: 9, name: "Parauga Spēlētājs", birthdate: "2010-03-05", number: null, position: null, status: "active", isVisible: true },
};
const props = { teamId: 1, seasonId: 1, sportId: 1, rows: [row], players: [], teams: [], seasons: [], memberships: [] };
const buttons = ($: ReturnType<typeof load>) => $("button").map((_, button) => $(button).text().trim()).get();

test("read only until «Labot»: the values as text, no field and no action that changes the roster", () => {
  const $ = load(renderToStaticMarkup(createElement(RosterEditor, props)));
  assert.equal($("input, select, textarea, form").length, 0);
  assert.deepEqual(buttons($).filter(Boolean), ["Labot"]);
  for (const words of ["Parauga Spēlētājs", "05.03.2010", "7", "Aizsargs", "aizgājis"]) assert.ok($.text().includes(words), words);
});

test("in editing: the row's fields, adding, moving, copying, importing and «Atcelt»", () => {
  const $ = load(renderToStaticMarkup(createElement(RosterEditMode, { ...props, onClose: () => {} })));
  for (const name of ["u:r5:number", "u:r5:position", "u:r5:photo", "u:r5:hasLeft", "rowIds"]) assert.equal($(`[name="${name}"]`).length, 1, name);
  for (const label of ["Atcelt", "Importēt sarakstu", "Kopēt"]) assert.ok(buttons($).includes(label), label);
  assert.ok(!buttons($).includes("Labot"));
  assert.ok(!buttons($).includes("Atmest izmaiņas"));
});

test("an empty roster can still be opened for editing", () => {
  const $ = load(renderToStaticMarkup(createElement(RosterEditor, { ...props, rows: [] })));
  assert.match($.text(), /Šajā sezonā sastāvs vēl nav aizpildīts/);
  assert.deepEqual(buttons($).filter(Boolean), ["Labot"]);
});
