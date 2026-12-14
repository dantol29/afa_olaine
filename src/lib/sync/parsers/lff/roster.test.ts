import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { readSyncFixture, TEAM } from "../../../../../test/sync-fixtures";
import { parseLffRoster, type LffRoster } from "./roster";
import type { ParseResult } from "../result";

const read = (name: string) => parseLffRoster(readSyncFixture(`lff/${name}`), TEAM);

function dataOf(result: ParseResult<LffRoster>): LffRoster {
  assert.ok(result.kind === "ok" || result.kind === "partial", `expected ok or partial, got ${result.kind}`);
  return result.data;
}

describe("parseLffRoster on a squad with groups, statistics and officials", () => {
  const result = read("team-roster.html");
  const roster = dataOf(result);

  test("reads every player with the heading of its group and the ids of the row", () => {
    assert.deepEqual(roster.players.map((player) => [player.name, player.positionGroupText, player.personId, player.regId]), [
      ["Jānis Paraugs", "Vārtsargi", "80001", "90001"],
      ["Pēteris Izdomātais", "Aizsargi", "80002", "90002"],
      ["Mārtiņš Demo", "Spēlētāji", "80003", "90003"],
      ["Andris Fiktīvais", "Spēlētāji", "80004", "90004"],
    ]);
  });

  test("a birth date with a trailing dot and one without it are both read", () => {
    assert.deepEqual(roster.players.slice(0, 2).map((player) => player.birthDate), ["2001-03-08", "2009-05-18"]);
  });

  test("the status text is kept as it stands", () => {
    assert.deepEqual(roster.players.map((player) => player.statusText), ["Amatieris (FSS)", "Amatieris", "Amatieris", "Amatieris"]);
  });

  test("statistics are taken by the title of the column; a dash is null and zero is zero", () => {
    assert.deepEqual(roster.players[0].stats, { games: 20, minutes: 1542, goals: null, yellow: null, red: null });
    assert.deepEqual(roster.players[1].stats, { games: 20, minutes: 1671, goals: 1, yellow: 2, red: null });
    assert.deepEqual(roster.players[3].stats, { games: 1, minutes: 90, goals: 0, yellow: 0, red: 0 });
  });

  test("a birth date that is not a date, or missing, is null and reported: partial", () => {
    assert.equal(result.kind, "partial");
    assert.deepEqual((result as { unread: unknown }).unread, [
      { code: "unreadableBirthDate", at: { part: "roster", index: 6 }, detail: "birth date is not a date" },
      { code: "unreadableBirthDate", at: { part: "roster", index: 7 }, detail: "no birth date label" },
    ]);
    assert.deepEqual(roster.players.slice(2).map((player) => player.birthDate), [null, null]);
  });

  test("officials come with role, group heading, id and birth date", () => {
    assert.deepEqual(roster.officials, [
      { sequence: 0, personId: "17001", name: "Oskars Maketa", roleText: "Direktors", groupText: "Kluba vadība", birthDate: "1972-03-13" },
      { sequence: 1, personId: "21001", name: "Roberts Skice", roleText: "Galvenais treneris", groupText: "Treneru korpuss", birthDate: "1987-12-08" },
      { sequence: 2, personId: "21002", name: "Artūrs Imitācija", roleText: "Vārtsargu treneris", groupText: "Treneru korpuss", birthDate: "1990-11-11" },
    ]);
  });

  test("the page and the stage are reported", () => {
    assert.equal(roster.teamName, "FK Piemērs");
    assert.equal(roster.stageName, "Parauga līga 2026 1. posma A grupa");
    assert.equal(roster.cid, "5001");
    assert.equal(roster.clubId, "1001");
  });
});

describe("parseLffRoster on the officials tab", () => {
  test("a page without the officials tab has officials null, and a clean roster is ok", () => {
    const result = read("team-roster-no-officials.html");
    assert.equal(result.kind, "ok");
    assert.equal(dataOf(result).officials, null);
  });

  test("an officials tab with nobody on it has an empty list, not null", () => {
    assert.deepEqual(dataOf(read("team-roster-empty-officials.html")).officials, []);
  });
});

describe("parseLffRoster refuses and reports", () => {
  test("a row of an unknown kind in the players list is reported: partial", () => {
    const result = read("team-unknown-roster-row.html");
    assert.equal(result.kind, "partial");
    assert.deepEqual((result as { unread: unknown }).unread, [{ code: "unknownRow", at: { part: "roster", index: 3 }, detail: 'class="tr loan"' }]);
    assert.equal(dataOf(result).players.length, 1);
  });

  test("a page without a squad tab is failed layoutUnknown", () => {
    const result = read("team-fixtures-only.html");
    assert.equal(result.kind === "failed" && result.reason, "layoutUnknown");
  });

  test("the squad of another club in the same stage is notThisPage", () => {
    assert.deepEqual(read("team-other-club.html"), {
      kind: "notThisPage",
      expected: { cid: "5001", clubId: "1001" },
      found: { cid: "5001", clubId: "1002" },
    });
  });

  test("the page of another stage is notThisPage", () => {
    assert.equal(read("team-other-stage.html").kind, "notThisPage");
  });

  test("a tournament page is notThisPage", () => {
    assert.equal(read("competition-page.html").kind, "notThisPage");
  });

  test("text that is not HTML is failed notHtml", () => {
    const result = parseLffRoster("nothing here", TEAM);
    assert.equal(result.kind === "failed" && result.reason, "notHtml");
  });
});

describe("parseLffRoster on a page cut off in the middle", () => {
  test("a page cut inside the players list is failed layoutUnknown", () => {
    const html = readSyncFixture("lff/team-roster.html");
    const result = parseLffRoster(html.slice(0, html.indexOf('<div class="tr player even"')), TEAM);
    assert.equal(result.kind === "failed" && result.reason, "layoutUnknown");
  });
});
