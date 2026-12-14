import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { readSyncFixture } from "../../../../../test/sync-fixtures";
import { parseViolaCalendar, violaCalendarPath, type ViolaCalendar, type ViolaCalendarRow } from "./calendar";
import type { ListParseResult, Note, Unread } from "../result";

const read = (name: string, seasonId = "9") => parseViolaCalendar(readSyncFixture(`viola/${name}`), { seasonId });

function dataOf(result: ListParseResult<ViolaCalendar>): ViolaCalendar {
  assert.ok(result.kind === "ok" || result.kind === "partial", `expected ok or partial, got ${result.kind}`);
  return result.data;
}
const notesOf = (result: ListParseResult<ViolaCalendar>): Note[] => (result.kind === "ok" || result.kind === "partial" || result.kind === "noGames" ? result.notes : []);
const unreadOf = (result: ListParseResult<ViolaCalendar>): Unread[] => (result.kind === "partial" ? result.unread : []);
const line = (row: ViolaCalendarRow) =>
  `${row.date} ${row.time ?? "--:--"} ${row.home.name} - ${row.away.name} ${row.score ? `${row.score.home}:${row.score.away}` : "-"}`;

describe("parseViolaCalendar on a full answer", () => {
  const result = read("calendar-full.json");

  test("is ok and lists every game in answer order, the score only for ended games", () => {
    assert.equal(result.kind, "ok");
    assert.deepEqual(notesOf(result), []);
    assert.deepEqual(dataOf(result).rows.map(line), [
      "2026-11-22 10:00 FK Paraugs - SK Izdomājums 3:1",
      "2026-11-22 11:00 Mākslas FK - FK Paraugs 0:0",
      "2026-12-13 10:00 FK Paraugs - Mākslas FK -",
      "2026-12-13 11:00 SK Izdomājums - FK Paraugs -",
    ]);
  });

  test("returns the full row of an ended game: number, teams with their numbers, venue, link", () => {
    assert.deepEqual(dataOf(result).rows[0], {
      sequence: 0,
      externalId: "901",
      date: "2026-11-22",
      time: "10:00",
      leagueText: null,
      home: { name: "FK Paraugs", teamId: "7", logoPath: "/img/seasonsteams/61/titlepic/logo_a.jpg" },
      away: { name: "SK Izdomājums", teamId: "8", logoPath: "/img/seasonsteams/62/titlepic/logo_b.jpg" },
      venueText: "Parauga halle",
      ended: true,
      score: { home: 3, away: 1 },
      gameUrl: "/kalendars/901/",
    });
  });

  test("a game not ended has ended false, no score and a link to its page", () => {
    const [, , future] = dataOf(result).rows;
    assert.deepEqual([future.ended, future.score, future.gameUrl], [false, null, "/kalendars/903/"]);
  });

  test("a 0:0 result of an ended game is a score, not a missing one", () => {
    assert.deepEqual(dataOf(result).rows[1].score, { home: 0, away: 0 });
  });

  test("a team without a file name has no logo", () => {
    assert.equal(dataOf(result).rows[1].home.logoPath, null);
  });

  test("keeps the season it was asked for", () => {
    assert.equal(dataOf(result).seasonId, "9");
  });
});

describe("parseViolaCalendar on an empty answer", () => {
  const reasonOf = (result: ListParseResult<ViolaCalendar>) => (result.kind === "failed" ? result.reason : result.kind);

  test("total 0 with no items is still failed emptyListUnconfirmed, never «no games»", () => {
    assert.equal(reasonOf(read("calendar-empty.json")), "emptyListUnconfirmed");
  });

  test("no items and no statement of total is failed emptyListUnconfirmed", () => {
    assert.equal(reasonOf(read("calendar-empty-unconfirmed.json")), "emptyListUnconfirmed");
  });

  test("an empty answer without the field list is failed emptyListUnconfirmed too", () => {
    assert.equal(reasonOf(parseViolaCalendar('{"total":"0","shown":0,"items":[]}', { seasonId: "9" })), "emptyListUnconfirmed");
  });

  test("total 3 with no items is failed emptyListUnconfirmed", () => {
    assert.equal(reasonOf(parseViolaCalendar('{"total":"3","fields":[],"items":[]}', { seasonId: "9" })), "emptyListUnconfirmed");
  });
});

describe("parseViolaCalendar on an answer that does not say how many games there are", () => {
  const full = JSON.parse(readSyncFixture("viola/calendar-full.json")) as Record<string, unknown>;
  const withChange = (change: Record<string, unknown>) => parseViolaCalendar(JSON.stringify({ ...full, ...change }), { seasonId: "9" });

  test("a missing total makes the list partial, with the games still read", () => {
    const result = withChange({ total: undefined });
    assert.equal(result.kind, "partial");
    assert.deepEqual(unreadOf(result), [{ code: "unknownRow", at: { part: "page", index: 0 }, detail: "the answer has no readable total" }]);
    assert.ok(dataOf(result).rows.length > 0);
  });

  test("a total that differs from the number of items makes the list partial", () => {
    const result = withChange({ total: "99" });
    assert.equal(result.kind, "partial");
    assert.match(unreadOf(result)[0].detail, /says total 99/);
  });

  test("a «shown» that differs from the number of items makes the list partial", () => {
    const result = withChange({ shown: 1 });
    assert.equal(result.kind, "partial");
    assert.match(unreadOf(result)[0].detail, /says shown 1/);
  });

  test("an answer cut off in the middle does not parse: failed layoutUnknown", () => {
    const text = readSyncFixture("viola/calendar-full.json");
    const result = parseViolaCalendar(text.slice(0, text.lastIndexOf("\n[")), { seasonId: "9" });
    assert.equal(result.kind === "failed" && result.reason, "layoutUnknown");
  });
});

describe("parseViolaCalendar on rows that repeat or are not understood", () => {
  const result = read("calendar-odd-rows.json");

  test("is partial, with what was lost reported by item position", () => {
    assert.equal(result.kind, "partial");
    assert.deepEqual(unreadOf(result), [
      { code: "rowWithoutDate", at: { part: "fixtures", index: 2 }, detail: "unreadable Date" },
      { code: "unreadableScore", at: { part: "fixtures", index: 4 }, detail: "ended game without a readable result" },
      { code: "unknownResultMark", at: { part: "fixtures", index: 5 }, detail: 'Ended "2"' },
      { code: "unknownRow", at: { part: "fixtures", index: 7 }, detail: "2 cells, 17 fields" },
      { code: "rowWithoutClubs", at: { part: "fixtures", index: 9 }, detail: "empty team name" },
      { code: "unknownRow", at: { part: "page", index: 0 }, detail: "the answer says total 11 but holds 10 items" },
    ]);
  });

  test("two identical rows stay two rows and the second is noted as a duplicate", () => {
    const rows = dataOf(result).rows;
    assert.deepEqual(rows.slice(0, 2).map((row) => [row.sequence, row.externalId]), [[0, "911"], [1, "911"]]);
    assert.deepEqual(notesOf(result).filter((note) => note.code === "duplicateExternalId"), [
      { code: "duplicateExternalId", at: { part: "fixtures", index: 1 }, detail: "idGame 911" },
    ]);
  });

  test("a row without time or venue is kept with a note each; one without a number has a null number and link", () => {
    const rows = dataOf(result).rows;
    const noTime = rows.find((row) => row.sequence === 3);
    assert.deepEqual([noTime?.time, noTime?.venueText], [null, null]);
    assert.deepEqual(notesOf(result).filter((note) => note.at?.index === 3), [
      { code: "noTime", at: { part: "fixtures", index: 3 } },
      { code: "noVenue", at: { part: "fixtures", index: 3 } },
    ]);
    const noNumber = rows.find((row) => row.sequence === 8);
    assert.deepEqual([noNumber?.externalId, noNumber?.gameUrl], [null, null]);
    assert.ok(notesOf(result).some((note) => note.code === "noExternalId" && note.at?.index === 8));
  });

  test("an ended game with no result is kept with a null score", () => {
    const row = dataOf(result).rows.find((candidate) => candidate.sequence === 4);
    assert.deepEqual([row?.ended, row?.score], [true, null]);
  });

  test("a row with an empty team name is dropped, not guessed; a missing team number is kept as null", () => {
    const rows = dataOf(result).rows;
    assert.equal(rows.some((row) => row.sequence === 9), false);
    assert.equal(rows.find((row) => row.sequence === 6)?.away.teamId, null);
  });
});

describe("parseViolaCalendar on an answer that is not the one expected", () => {
  test("a row that names another season is notThisPage", () => {
    assert.deepEqual(read("calendar-other-season.json"), { kind: "notThisPage", expected: { seasonId: "9" }, found: { seasonId: "8" } });
  });

  test("the same row is accepted when its season is the expected one", () => {
    assert.equal(read("calendar-other-season.json", "8").kind, "ok");
  });

  test("an answer without the game fields is failed layoutUnknown", () => {
    const result = read("calendar-unknown-shape.json");
    assert.equal(result.kind === "failed" && result.reason, "layoutUnknown");
  });

  test("a page instead of JSON is failed notHtml; broken JSON and a non-object are failed", () => {
    const reason = (body: string) => {
      const result = parseViolaCalendar(body, { seasonId: "9" });
      return result.kind === "failed" ? result.reason : result.kind;
    };
    assert.equal(reason("<html><body>login</body></html>"), "notHtml");
    assert.equal(reason("{not json"), "layoutUnknown");
    assert.equal(reason(""), "badInput");
    assert.equal(reason("[1,2]"), "layoutUnknown");
    assert.equal(reason('{"total":"1"}'), "layoutUnknown");
    assert.equal(reason(undefined as unknown as string), "badInput");
  });

  test("a season that is not a number is failed badInput", () => {
    assert.equal(parseViolaCalendar(readSyncFixture("viola/calendar-full.json"), { seasonId: "x" }).kind, "failed");
  });
});

describe("violaCalendarPath", () => {
  test("asks for the calendar of one season with the filter in the state parameter", () => {
    const path = violaCalendarPath("7");
    assert.ok(path.startsWith("/rmodel.php?action=mytable&name=calendar&state="));
    assert.equal(decodeURIComponent(path.split("state=")[1]), '{"filter":{"Season":7}}');
  });
});
