import assert from "node:assert/strict";
import { before, test } from "node:test";

import { load } from "cheerio";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import * as schema from "@/db/schema";

import { signInAs } from "../../../../test/admin-session";
import { insertDataset, type Dataset } from "../../../../test/dataset";
import { applySchema, db } from "../../../../test/db";
import ChampionshipsPage from "./cempionati/page";
import TeamsPage from "./komandas/page";
import OpponentsPage from "./pretinieki/page";
import GamesPage from "./speles/page";

// What the search of the four lists looks through: each row carries the words it is found by.

let data: Dataset;

before(async () => {
  await applySchema();
  await signInAs();
  data = await insertDataset(db);
  await db.insert(schema.opponentAliases).values({ ownerId: data.opponents.paraugciems, kind: "name", sourceType: null, value: "Paraugciems FK/LFF", createdAt: 0 });
});

async function searchWords(page: Promise<React.ReactNode> | React.ReactNode) {
  const $ = load(renderToStaticMarkup(createElement("div", null, await page)));
  assert.equal($("input[type=search]").length, 1, "the page has one search field");
  return {
    items: $("[data-admin-search-item]").map((_, element) => $(element).attr("data-admin-search-item")).get(),
    groups: $("[data-admin-search-group]").length,
    text: $.root().text(),
  };
}

test("teams are found by name, sport and gender, each sport a group of its own", async () => {
  const { items, groups } = await searchWords(TeamsPage({ searchParams: Promise.resolve({}) }));
  assert.ok(items.some((item) => item.startsWith("Pamatsastāvs Futbols ")), items.join(" | "));
  assert.ok(items.some((item) => item.startsWith("U15 Futzāls ")));
  assert.equal(groups, 2);
});

test("an opponent is found by its name and by every other spelling", async () => {
  const { items } = await searchWords(OpponentsPage({ searchParams: Promise.resolve({}) }));
  assert.deepEqual(items, ["FK Paraugciems Paraugciems FK/LFF"]);
});

test("a championship is found by name, season, sport and its entries' names", async () => {
  const { items } = await searchWords(ChampionshipsPage());
  assert.deepEqual(items, ["Parauga līga U15 2026 Futbols AFA Olaine AFA Olaine-2"]);
});

test("a game is found by sides, championship, place and date; the field says it looks at the listed games only", async () => {
  const { items, text } = await searchWords(GamesPage({ searchParams: Promise.resolve({}) }));
  assert.ok(items.includes("AFA Olaine FK Paraugciems Parauga līga U15 Olaines pilsētas stadions 09.05.2026"), items.join(" | "));
  assert.match(text, /Meklē parādītajās spēlēs; vecākām lietojiet filtrus\./);
});
