import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { categoryCode, filterArticles, groupTeamOptionsBySport, newsCategoryOptions, newsTeamOptions, parseCategoryParam, parseNewsTeamParam } from "@/lib/news-filters";

const girls = { id: 3, name: "WU12", sort: 0, sport: "Futbols", isActive: true };
const league = { id: 1, name: "2. liga", sort: 1, sport: "Futbols", isActive: true };

const articles = [
  { category: "Klubs" as const, teams: [] },
  { category: "Spēles" as const, teams: [girls] },
  { category: "Treniņi" as const, teams: [league] },
  { category: "Spēles" as const, teams: [league] },
];

describe("newsTeamOptions", () => {
  test("lists each team once in the admin team order and skips club-wide articles", () => {
    assert.deepEqual(newsTeamOptions(articles), [{ id: 3, name: "WU12", sport: "Futbols" }, { id: 1, name: "2. liga", sport: "Futbols" }]);
  });

  test("teams of the same name in two sports stay apart, grouped by sport", () => {
    const options = newsTeamOptions([
      { category: "Spēles", teams: [{ id: 7, name: "U15", sort: 0, sport: "Futzāls", isActive: true }, { id: 2, name: "U15", sort: 1, sport: "Futbols", isActive: true }] },
      { category: "Spēles", teams: [{ id: 1, name: "Pamatsastāvs", sort: 0, sport: "Futbols", isActive: true }] },
    ]);
    assert.deepEqual(options.map((option) => option.id), [1, 2, 7]);
    assert.deepEqual(groupTeamOptionsBySport(options).map((group) => [group.sport, group.options.map((option) => option.id)]), [
      ["Futbols", [1, 2]],
      ["Futzāls", [7]],
    ]);
  });

  test("an inactive team is not offered; its articles stay in the unfiltered list", () => {
    const gone = { id: 9, name: "U19", sort: 2, sport: "Futbols", isActive: false };
    const withOld = [...articles, { category: "Spēles" as const, teams: [gone] }, { category: "Klubs" as const, teams: [gone, girls] }];
    const options = newsTeamOptions(withOld);
    assert.deepEqual(options.map((option) => option.id), [girls.id, league.id]);
    assert.equal(parseNewsTeamParam(String(gone.id), options), null, "an address naming it means no filter");
    assert.equal(filterArticles(withOld, null, null).length, withOld.length);
    assert.equal(filterArticles(withOld, girls.id, null).length, 2);
  });

  test("teams of one sport make one group", () => {
    assert.equal(groupTeamOptionsBySport(newsTeamOptions(articles)).length, 1);
  });
});

describe("categories", () => {
  test("options are distinct and ordered", () => {
    assert.deepEqual(newsCategoryOptions(articles), ["Klubs", "Spēles", "Treniņi"]);
  });

  test("codes are ASCII and round-trip", () => {
    assert.equal(categoryCode("Spēles"), "speles");
    assert.equal(parseCategoryParam("speles", newsCategoryOptions(articles)), "Spēles");
  });

  test("unknown, unused or missing codes mean no filter", () => {
    const options = newsCategoryOptions(articles);
    assert.equal(parseCategoryParam("pasakumi", options), null);
    assert.equal(parseCategoryParam("Spēles", options), null);
    assert.equal(parseCategoryParam("nope", options), null);
    assert.equal(parseCategoryParam(null, options), null);
  });
});

describe("filterArticles", () => {
  test("no filters keeps everything, including club-wide articles", () => {
    assert.equal(filterArticles(articles, null, null).length, 4);
  });

  test("team and category combine", () => {
    assert.equal(filterArticles(articles, 1, null).length, 2);
    assert.equal(filterArticles(articles, 1, "Spēles").length, 1);
    assert.equal(filterArticles(articles, 3, "Treniņi").length, 0);
  });

  test("an article of several teams shows under each of them, and once without a team filter", () => {
    const both = [{ category: "Klubs" as const, teams: [girls, league] }];
    assert.deepEqual([null, girls.id, league.id, 99].map((teamId) => filterArticles(both, teamId, null).length), [1, 1, 1, 0]);
    assert.deepEqual(newsTeamOptions(both).map((option) => option.id), [girls.id, league.id]);
  });
});
