import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { readSyncFixture } from "../../../../test/sync-fixtures";
import { parseViolaCalendar } from "../parsers/viola/calendar";
import { parseViolaGame } from "../parsers/viola/game";
import { normalizeViolaRow, readViolaList, violaProtocolRead, violaTeams } from "./viola";

describe("Viola", () => {
  test("the season list: rows become observations with the game page on the tournament's host", () => {
    const reading = readViolaList(parseViolaCalendar(readSyncFixture("viola/calendar-full.json"), { seasonId: "9" }));
    assert.ok(reading.kind === "read");
    assert.equal(reading.list, "full");
    const game = normalizeViolaRow(reading.rows[0], 201, { kind: "skipped" }, "https://turnirs.example");
    assert.equal(game.sourceType, "viola");
    assert.equal(game.status, "normal");
    assert.match(game.protocolUrl ?? "", /^https:\/\/turnirs\.example\/kalendars\/\d+\/$/);
    assert.ok(violaTeams(reading.rows).every((team) => team.logoUrl === null));
  });

  test("an empty answer is a read error; odd rows make the list partial", () => {
    assert.equal(readViolaList(parseViolaCalendar(readSyncFixture("viola/calendar-empty.json"), { seasonId: "9" })).kind, "error");
    // A parser answer of "no games" too: an empty list would make every linked game "missing".
    assert.deepEqual(readViolaList({ kind: "noGames", notes: [] }), { kind: "error", error: "saraksts tukšs" });
    const odd = readViolaList(parseViolaCalendar(readSyncFixture("viola/calendar-odd-rows.json"), { seasonId: "9" }));
    assert.equal(odd.kind === "read" && odd.list, "partial");
  });

  test("a game page: goals and cards on their side; no lineups, coaches or referees", () => {
    const protocol = violaProtocolRead(parseViolaGame(readSyncFixture("viola/game-played.html"), { seasonId: "9" }));
    assert.ok(protocol.kind === "read");
    assert.equal(protocol.protocol.lineups, null);
    // Viola says nothing about extra time: unknown, not "no".
    assert.equal(protocol.protocol.extraTime, undefined);
    assert.deepEqual(protocol.protocol.coaches, []);
    assert.ok(protocol.protocol.events!.some((event) => event.kind === "goal") && protocol.protocol.events!.some((event) => event.kind === "red"));
  });
});
