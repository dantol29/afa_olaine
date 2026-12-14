import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { load } from "cheerio";

import { EntryRosterEditMode, EntryRosterEditor } from "./entry-roster-editor";

// An entry's roster opens to be read, like a team's.

const rows = [{
  id: 5, number: 7, position: "Vārtsargs", isGuest: true, isFormer: false, version: "v",
  player: { id: 9, name: "Parauga Spēlētājs", birthdate: "2010-03-05", isVisible: true },
}];
const buttons = ($: ReturnType<typeof load>) => $("button").map((_, button) => $(button).text().trim()).get();

test("read only until «Labot»: no field and no way to add", () => {
  const $ = load(renderToStaticMarkup(createElement(EntryRosterEditor, { entryId: 1, rows })));
  assert.equal($("input, select, textarea, form").length, 0);
  assert.deepEqual(buttons($).filter(Boolean), ["Labot"]);
  for (const words of ["Parauga Spēlētājs", "7", "Vārtsargs", "viesis"]) assert.ok($.text().includes(words), words);
});

test("in editing: number, position, the ways to add and «Atcelt»", () => {
  const $ = load(renderToStaticMarkup(createElement(EntryRosterEditMode, { entryId: 1, rows, onClose: () => {} })));
  for (const name of ["u:r5:number", "u:r5:position"]) assert.equal($(`[name="${name}"]`).length, 1, name);
  for (const label of ["Atcelt", "Ielīmēt tekstu", "Pievienot manuāli"]) assert.ok(buttons($).includes(label), label);
  assert.ok(!buttons($).includes("Labot"));
});
