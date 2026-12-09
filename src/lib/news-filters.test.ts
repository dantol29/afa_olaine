import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { categoryCode, filterArticles, groupTeamOptionsBySport, newsCategoryOptions, newsTeamOptions, parseCategoryParam } from "@/lib/news-filters";

const articles = [
  { category: "Klubs" as const },
  { category: "Spēles" as const, teamId: 3, team: "WU12", teamSort: 0, teamSport: "Futbols" },
  { category: "Treniņi" as const, teamId: 1, team: "2. liga", teamSort: 1, teamSport: "Futbols" },
  { category: "Spēles" as const, teamId: 1, team: "2. liga", teamSort: 1, teamSport: "Futbols" },
];

describe("newsTeamOptions", () => {
  test("lists each team once in the admin team order and skips club-wide articles", () => {
    assert.deepEqual(newsTeamOptions(articles), [{ id: 3, name: "WU12", sport: "Futbols" }, { id: 1, name: "2. liga", sport: "Futbols" }]);
  });

  test("teams of the same name in two sports stay apart, grouped by sport", () => {
    const options = newsTeamOptions([
      { category: "Spēles", teamId: 7, team: "U15", teamSort: 0, teamSport: "Futzāls" },
      { category: "Spēles", teamId: 2, team: "U15", teamSort: 1, teamSport: "Futbols" },
      { category: "Spēles", teamId: 1, team: "Pamatsastāvs", teamSort: 0, teamSport: "Futbols" },
    ]);
    assert.deepEqual(options.map((option) => option.id), [1, 2, 7]);
    assert.deepEqual(groupTeamOptionsBySport(options).map((group) => [group.sport, group.options.map((option) => option.id)]), [
      ["Futbols", [1, 2]],
      ["Futzāls", [7]],
    ]);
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
});
