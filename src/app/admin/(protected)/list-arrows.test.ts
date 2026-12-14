import assert from "node:assert/strict";
import { before, test } from "node:test";

import { load } from "cheerio";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import * as schema from "@/db/schema";

import { signInAs } from "../../../../test/admin-session";
import { insertDataset } from "../../../../test/dataset";
import { applySchema, db } from "../../../../test/db";
import TeamsPage from "./komandas/page";
import ClubPagesPage from "./club-pages/page";
import SeasonsPage from "./sezonas/page";

// Where the arrows of an ordered table stand: not by «Nr.», but at the right, just before the delete button.

before(async () => {
  await applySchema();
  await signInAs();
  const data = await insertDataset(db);
  // Each sport has one season: a second football one gives a group that can be moved, futsal stays alone.
  await db.insert(schema.seasons).values({ sportId: data.sports.football, name: "2025", sortOrder: 2025, createdAt: 0 });
  await db.insert(schema.clubPages).values(["viens", "divi"].map((slug, order) => ({ slug, title: slug, description: "", body: "", displayOrder: order, createdAt: 0, updatedAt: 0 })));
});

for (const [name, page] of [["Komandas", () => TeamsPage({ searchParams: Promise.resolve({}) })], ["Sezonas", () => SeasonsPage()], ["Kluba lapas", () => ClubPagesPage()]] as const) {
  test(`${name}: the number stands alone, the arrows come just before «Dzēst»; a group of one has none`, async () => {
    const $ = load(renderToStaticMarkup(createElement("div", null, await page())));
    let moved = 0;
    for (const body of $("tbody").toArray()) {
      const rows = $(body).children("tr").toArray().filter((row) => $(row).children("td").length > 1);
      for (const row of rows) {
        const cells = $(row).children("td");
        assert.match(cells.first().text(), /^\d+\.$/);
        assert.equal(cells.first().find("button").length, 0);
        const words = cells.last().find("button").map((_, button) => $(button).attr("title") ?? $(button).text()).get();
        assert.deepEqual(words, rows.length > 1 ? ["Uz augšu", "Uz leju", "Dzēst"] : ["Dzēst"]);
        if (rows.length > 1) moved++;
      }
    }
    assert.ok(moved > 0, "the dataset has a group that can be moved");
  });
}
