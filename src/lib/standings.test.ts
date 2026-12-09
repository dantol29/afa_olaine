import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { parseStandingsHtml } from "@/lib/standings";
import { OTRA_LIGA_FIXTURES_URL, OTRA_LIGA_SCORERS_URL, OTRA_LIGA_STANDINGS_URL, readLffFixture } from "../../test/lff";

const page = readLffFixture("otra-liga-2026.html");

describe("parseStandingsHtml", () => {
  // Which table is ours is decided by rules/standings-row from the entry's number and names (required change 4), not
  // by the parser and not by the word "Olaine".
  test("returns every table of the page in order, each row with the club's LFF number", () => {
    const tables = parseStandingsHtml(page, OTRA_LIGA_STANDINGS_URL);
    assert.deepEqual(tables.map((rows) => rows.map((row) => [row.pos, row.team, row.clubNumber])), [
      [[1, "BFC Daugavpils-2", "11945"], [2, "FK Liepāja-2 / LFS", "38975"]],
      [[1, "FK Liepāja-2 / LFS", "38975"], [5, "FK Ķekava / Auda", "36529"], [7, "AFA Olaine", "13841"], [10, "FK Iecava", "36432"]],
    ]);
  });

  test("reads every number column, including a negative goal difference", () => {
    const olaine = parseStandingsHtml(page, OTRA_LIGA_STANDINGS_URL).flat().find((row) => row.team === "AFA Olaine");
    assert.deepEqual(olaine, {
      pos: 7,
      team: "AFA Olaine",
      clubNumber: "13841",
      logo: "https://lff.lv/files/images_comet/2d/7/_resized/2d72be9e0e3dc15d3a4350f9341b24bc14c143ec_110_110_withoutgrow.png",
      played: 18,
      wins: 6,
      draws: 1,
      losses: 11,
      goalsFor: 37,
      goalsAgainst: 56,
      goalDiff: -19,
      points: 19,
    });
  });

  test("reads a goal difference written with a plus sign", () => {
    const leader = parseStandingsHtml(page, OTRA_LIGA_STANDINGS_URL)[1][0];
    assert.equal(leader.goalDiff, 69);
    assert.equal(leader.points, 48);
  });

  test("a row without a club number in its link gets null", () => {
    const tables = parseStandingsHtml(page.replace(/klubi\/afa-olaine-13841\//g, "klubi/afa-olaine/"), OTRA_LIGA_STANDINGS_URL);
    assert.equal(tables.flat().find((row) => row.team === "AFA Olaine")?.clubNumber, null);
  });

  test("a tab that is not on the page is an error, not a read of the whole page", () => {
    assert.throws(
      () => parseStandingsHtml(page, OTRA_LIGA_STANDINGS_URL.replace("content_1_4", "content_1_9")),
      /LFF page has no tab #tabContent_1_9/,
    );
  });

  test("a missing logo gives null and a relative logo path is resolved against the page URL", () => {
    // Edited markup: LFF showed a logo for every club when the fixture was captured.
    const html = page
      .replace(/(<div class="tr row"><div><span>7<\/span><\/div><div><div class="logo">)<img [^>]*>/, "$1")
      .replace(/(<div class="tr row"><div><span>5<\/span><\/div><div><div class="logo"><img alt="" src=")https:\/\/lff\.lv/, "$1");
    const rows = parseStandingsHtml(html, OTRA_LIGA_STANDINGS_URL).flat();
    assert.equal(rows.find((row) => row.team === "AFA Olaine")?.logo, null);
    assert.equal(
      rows.find((row) => row.team === "FK Ķekava / Auda")?.logo,
      "https://lff.lv/files/images_comet/61/0/_resized/610f95281bad104d9f1a0a43cd36506912a5a52a_110_110_withoutgrow.png",
    );
  });

  test("a URL pointing at a tab without a table throws a clear error", () => {
    assert.throws(() => parseStandingsHtml(page, OTRA_LIGA_FIXTURES_URL), /LFF standings layout was not recognized \(tables=0/);
    assert.throws(() => parseStandingsHtml(page, OTRA_LIGA_SCORERS_URL), /LFF standings layout was not recognized/);
  });

  test("a table that lost a number column throws instead of shifting values into the wrong fields", () => {
    const html = page.replace(/<div>[+-]\d+<\/div>/g, "");
    assert.throws(() => parseStandingsHtml(html, OTRA_LIGA_STANDINGS_URL), /LFF standings layout was not recognized \(tables=2/);
  });
});
