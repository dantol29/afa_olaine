import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { load } from "cheerio";

import { MatchCard, type MatchCardGame } from "./match-card";

const GAME: MatchCardGame = {
  id: 1, day: "09", month: "MAI", year: "2026", weekday: "SESTD.", time: "11:00", league: "Parauga līga",
  home: { name: "AFA Olaine" }, away: { name: "FK Paraugciems" }, venue: "Parauga stadions",
};

function render(game: MatchCardGame) {
  return load(renderToStaticMarkup(createElement(MatchCard, { game, homeBorderStripe: "none", awayBorderStripe: "none" })));
}

test("shows the address with a map link kept on one line with its last word", () => {
  const $ = render({ ...GAME, venueAddress: "Parauga iela 1, Olaine" });
  const link = $("a");
  assert.equal(link.length, 1);
  assert.equal(link.attr("href"), "https://www.google.com/maps/search/?api=1&query=Parauga%20iela%201%2C%20Olaine");
  assert.equal(link.attr("aria-label"), "Atvērt Google Maps: Parauga iela 1, Olaine");
  assert.deepEqual([link.attr("target"), link.attr("rel")], ["_blank", "noopener noreferrer"]);
  assert.equal(link.parent().text().trim(), "Olaine");
  assert.equal(link.closest("p").text().trim(), "Parauga iela 1, Olaine");
});

test("a venue without an address leaves the card without a second line or a link", () => {
  const $ = render({ ...GAME, venueAddress: null });
  assert.equal($("a").length, 0);
  assert.equal($("p").last().text(), "Parauga stadions");
});
