import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { load } from "cheerio";

import type { SearchResults } from "@/lib/search-server";
import { SearchResultGroups } from "./site-search";

const results: SearchResults = {
  articles: [{ slug: "paraugs", path: "/jaunumi/paraugs-1", title: "Parauga ziņa", excerpt: "Īsi.", image: "/uploads/news/paraugs.jpg" }],
  players: [
    { id: 1, name: "Pēteris Paraugs", photoUrl: "/uploads/players/peteris.png", teams: "U15", isFormer: false },
    { id: 2, name: "Jānis Bezfoto", photoUrl: null, teams: null, isFormer: true },
  ],
  staff: [{ id: 3, name: "Anna Parauga", role: "Trenere", photoUrl: "/uploads/staff/anna.png" }],
  teams: [{ id: 4, name: "U15", sport: "Futbols", path: "/komanda?komanda=4" }],
};

test("players and staff are shown with their photo, or a placeholder of the same size without one", () => {
  const $ = load(renderToStaticMarkup(createElement(SearchResultGroups, { results, onNavigate: () => {} })));
  const rows = (title: string) => $(`section[aria-label="${title}"] li`).toArray().map((row) => [
    // next/image's address names the file as a query value here; the site's config serves it as is.
    decodeURIComponent($(row).find("img").attr("src") ?? "").match(/\/uploads\/[^&]+/)?.[0] ?? null,
    $(row).find("[data-search-photo]").length,
  ]);
  assert.deepEqual(rows("Spēlētāji"), [["/uploads/players/peteris.png", 1], [null, 1]]);
  assert.deepEqual(rows("Treneri"), [["/uploads/staff/anna.png", 1]]);
  assert.deepEqual(rows("Jaunumi"), [[null, 0]]);
  assert.deepEqual(rows("Komandas"), [[null, 0]]);
});
