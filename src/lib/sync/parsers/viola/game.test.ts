import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { readSyncFixture } from "../../../../../test/sync-fixtures";
import { parseViolaGame, type ViolaEvent, type ViolaGame, type ViolaGameExpectation } from "./game";
import type { Note, ParseResult, Unread } from "../result";

const EXPECT: ViolaGameExpectation = { seasonId: "9" };
const read = (name: string, expect: ViolaGameExpectation = EXPECT) => parseViolaGame(readSyncFixture(`viola/${name}`), expect);

function dataOf(result: ParseResult<ViolaGame>): ViolaGame {
  assert.ok(result.kind === "ok" || result.kind === "partial", `expected ok or partial, got ${result.kind}`);
  return result.data;
}
const notesOf = (result: ParseResult<ViolaGame>): Note[] => (result.kind === "ok" || result.kind === "partial" ? result.notes : []);
const unreadOf = (result: ParseResult<ViolaGame>): Unread[] => (result.kind === "partial" ? result.unread : []);
const brief = (event: ViolaEvent) =>
  `${event.kind} ${event.side} ${event.minuteText} ${event.player?.name ?? "?"}${event.secondPlayer ? ` (${event.secondPlayer.name})` : ""} ${event.runningScore ? `${event.runningScore.home}:${event.runningScore.away}` : "-"}`;

describe("parseViolaGame on a played game", () => {
  const result = read("game-played.html");
  const data = dataOf(result);

  test("is ok with no notes", () => {
    assert.equal(result.kind, "ok");
    assert.deepEqual(notesOf(result), []);
  });

  test("reads the header: season, teams with their numbers, score, date, time and venue", () => {
    assert.deepEqual(
      [data.seasonId, data.home, data.away, data.score, data.date, data.time, data.venueText],
      ["9", { name: "FK Paraugs", teamId: "7" }, { name: "SK Izdomājums", teamId: "8" }, { home: 3, away: 1 }, "2026-11-22", "11:00", "Parauga halle"],
    );
  });

  test("lists goals and cards in table order, the side being the column that holds the icon", () => {
    assert.deepEqual(data.events.map(brief), [
      "goal home 05 Jānis Paraugs (Kārlis Piemērs) 1:0",
      "goal away 10 Dainis Izdomāts 1:1",
      "yellow home 12 Kārlis Piemērs -",
      "goal home 20 Jānis Paraugs 2:1",
      "red away 25 Dainis Izdomāts -",
      "goal home 31 Mārtiņš Demo (Jānis Paraugs) 3:1",
    ]);
  });

  test("returns a goal with an assist in full: minute as a number, person numbers, running score", () => {
    assert.deepEqual(data.events[0], {
      sequence: 0,
      kind: "goal",
      side: "home",
      minute: 5,
      minuteText: "05",
      player: { name: "Jānis Paraugs", personId: "101" },
      secondPlayer: { name: "Kārlis Piemērs", personId: "102" },
      runningScore: { home: 1, away: 0 },
    });
  });

  test("the yellowpenalty icon is a yellow card and redpenalty a red one: no assist, no running score", () => {
    assert.deepEqual(data.events[2], {
      sequence: 2, kind: "yellow", side: "home", minute: 12, minuteText: "12",
      player: { name: "Kārlis Piemērs", personId: "102" }, secondPlayer: null, runningScore: null,
    });
    assert.equal(data.events[4].kind, "red");
  });

  test("the goals of each side add up to the score", () => {
    const goals = { home: 0, away: 0 };
    for (const event of data.events) if (event.kind === "goal") goals[event.side] += 1;
    assert.deepEqual(goals, data.score);
  });
});

describe("parseViolaGame on a game that has not been played", () => {
  const result = read("game-future.html");

  test("has no score and no events and is ok", () => {
    assert.equal(result.kind, "ok");
    const data = dataOf(result);
    assert.equal(data.score, null);
    assert.deepEqual(data.events, []);
    assert.deepEqual([data.date, data.time, data.venueText], ["2026-12-13", "13:00", "Parauga halle"]);
    assert.deepEqual(notesOf(result), []);
  });
});

describe("parseViolaGame on another season or another team", () => {
  test("a team link with another season is notThisPage with what was expected and what was found", () => {
    assert.deepEqual(read("game-other-season.html"), {
      kind: "notThisPage",
      expected: { seasonId: "9", homeTeamId: "7", awayTeamId: "8" },
      found: { seasonId: "8", homeTeamId: "7", awayTeamId: "8" },
    });
  });

  test("a team number that differs from the expected one is notThisPage", () => {
    const result = read("game-played.html", { seasonId: "9", homeTeamId: "7", awayTeamId: "5" });
    assert.equal(result.kind, "notThisPage");
  });

  test("matching team numbers are accepted", () => {
    assert.equal(read("game-played.html", { seasonId: "9", homeTeamId: "7", awayTeamId: "8" }).kind, "ok");
  });
});

describe("parseViolaGame on rows and values it does not understand", () => {
  test("an unknown icon class loses only that event: partial with the row and the class, the rest kept", () => {
    const result = read("game-unknown-event.html");
    assert.equal(result.kind, "partial");
    assert.deepEqual(unreadOf(result), [{ code: "unknownEventClass", at: { part: "events", index: 1 }, detail: 'class "var_check"' }]);
    assert.deepEqual(dataOf(result).events.map((event) => event.sequence), [0, 2]);
  });

  test("an unreadable minute, an unreadable running score and an empty row are each reported by their row", () => {
    const result = read("game-odd-rows.html");
    assert.equal(result.kind, "partial");
    assert.deepEqual(unreadOf(result), [
      { code: "unreadableMinute", at: { part: "events", index: 1 }, detail: "minute text of 1 characters" },
      { code: "unreadableScore", at: { part: "events", index: 2 }, detail: "running score of a goal" },
      { code: "unknownRow", at: { part: "events", index: 3 }, detail: "event icons: 0 left, 0 right" },
    ]);
    const { events } = dataOf(result);
    assert.equal(events.length, 3);
    assert.equal(events[1].minute, null);
    assert.equal(events[2].runningScore, null);
  });

  test("a game without time and venue keeps its date and gets a note each", () => {
    const result = read("game-no-time-no-venue.html");
    assert.equal(result.kind, "ok");
    const data = dataOf(result);
    assert.deepEqual([data.date, data.time, data.venueText], ["2026-11-22", null, null]);
    assert.deepEqual(notesOf(result), [{ code: "noTime", at: { part: "header", index: 0 } }, { code: "noVenue", at: { part: "header", index: 0 } }]);
  });

  test("a score that does not match the goals is noted, not repaired", () => {
    const result = read("game-score-mismatch.html");
    assert.equal(result.kind, "ok");
    assert.deepEqual(notesOf(result), [{ code: "scoreGoalsMismatch", detail: "score 5:0, goals in the table 1:0" }]);
    assert.deepEqual(dataOf(result).score, { home: 5, away: 0 });
  });

  test("a date that cannot be read is reported and the date is null", () => {
    const result = read("game-bad-date.html");
    assert.equal(result.kind, "partial");
    assert.deepEqual(unreadOf(result), [{ code: "rowWithoutDate", at: { part: "header", index: 0 }, detail: "unreadable date" }]);
    assert.equal(dataOf(result).date, null);
  });
});

describe("parseViolaGame on things that are not a game page", () => {
  test("text that is not HTML is failed notHtml", () => {
    const result = parseViolaGame("just words", EXPECT);
    assert.deepEqual(result, { kind: "failed", reason: "notHtml", detail: "the text is not an HTML page" });
  });

  test("a page without the result table is failed layoutUnknown", () => {
    const result = parseViolaGame("<html><body><div>hello</div></body></html>", EXPECT);
    assert.equal(result.kind, "failed");
    assert.equal(result.kind === "failed" && result.reason, "layoutUnknown");
  });

  test("a non-string input does not throw", () => {
    const result = parseViolaGame(undefined as unknown as string, EXPECT);
    assert.equal(result.kind, "failed");
  });
});

describe("parseViolaGame on goals whose scorer link is empty", () => {
  const result = read("game-empty-scorer.html");

  test("the goals are kept with no player, a note each, and the result stays ok", () => {
    assert.equal(result.kind, "ok");
    assert.deepEqual(notesOf(result), [
      { code: "goalWithoutPlayer", at: { part: "events", index: 0 } },
      { code: "goalWithoutPlayer", at: { part: "events", index: 3 } },
    ]);
    const { events } = dataOf(result);
    assert.equal(events.length, 6);
    assert.deepEqual(events.map((event) => event.player === null), [true, false, false, true, false, false]);
  });

  test("an empty scorer link with an assist link keeps the assist", () => {
    assert.deepEqual(dataOf(result).events[0], {
      sequence: 0, kind: "goal", side: "home", minute: 5, minuteText: "05",
      player: null, secondPlayer: { name: "Kārlis Piemērs", personId: "102" }, runningScore: { home: 1, away: 0 },
    });
  });

  test("the goals still add up to the score", () => {
    const goals = { home: 0, away: 0 };
    for (const event of dataOf(result).events) if (event.kind === "goal") goals[event.side] += 1;
    assert.deepEqual(goals, dataOf(result).score);
  });

  test("an empty player link on a card is still an unread row", () => {
    const html = readSyncFixture("viola/game-played.html").replace('<a class="player" href="/statistika/karlis-piemers/102/" filename="/img/x.jpg">Kārlis Piemērs</a>\n\t\t\t\t\t\t\t\t\t\t</span>\n\t\t\t\t\t\t\t\t</td>\n\t\t\t\t\t\t\t\t<td class="result active"></td>', "<a class=\"player\" href=\"/statistika///\"></a></span></td><td class=\"result active\"></td>");
    const broken = parseViolaGame(html, EXPECT);
    assert.equal(broken.kind, "partial");
    assert.deepEqual(unreadOf(broken).map((item) => item.code), ["unknownRow"]);
  });
});

describe("parseViolaGame on a page cut off in the middle", () => {
  test("a page cut before its last row is failed layoutUnknown, not a game with fewer goals", () => {
    const html = readSyncFixture("viola/game-played.html");
    const result = parseViolaGame(html.slice(0, html.lastIndexOf("<tr>")), EXPECT);
    assert.equal(result.kind === "failed" && result.reason, "layoutUnknown");
  });
});

describe("parseViolaGame on a goal that shows only an assist", () => {
  test("a bracketed first link is never taken as the scorer: unknownRow, the goal is not kept", () => {
    const html = readSyncFixture("viola/game-played.html").replace('<a class="player" href="/statistika/karlis-piemers/102/" filename="/img/x.jpg">(Kārlis Piemērs)</a>', '<a class="player" href="/statistika/karlis-piemers/102/" filename="/img/x.jpg">(Kārlis Piemērs)</a>').replace('<a class="player" href="/statistika/janis-paraugs/101/" filename="/img/x.jpg">Jānis Paraugs</a>\n<a class="player" href="/statistika/karlis-piemers/102/"', '<a class="player" href="/statistika/karlis-piemers/102/"');
    const result = parseViolaGame(html, EXPECT);
    assert.equal(result.kind, "partial");
    assert.deepEqual(unreadOf(result), [{ code: "unknownRow", at: { part: "events", index: 0 }, detail: "1 player links" }]);
    assert.equal(dataOf(result).events.some((event) => event.player?.name === "Kārlis Piemērs" && event.kind === "goal"), false);
  });
});
