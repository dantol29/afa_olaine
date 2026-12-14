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

  test("an identical row twice: one row with a game number, both without; the list stays full", () => {
    const full = parseViolaCalendar(readSyncFixture("viola/calendar-full.json"), { seasonId: "9" });
    assert.ok(full.kind === "ok");
    for (const [externalId, rows] of [[full.data.rows[0].externalId, 1], [null, 2]] as const) {
      const row = { ...full.data.rows[0], externalId };
      const reading = readViolaList({ ...full, data: { ...full.data, rows: [row, { ...row, sequence: 1 }] } });
      assert.ok(reading.kind === "read");
      assert.deepEqual([reading.list, reading.problems, reading.rows.length], ["full", [], rows]);
    }
  });

  test("an answer that holds one game twice: full when its total counts both, partial when it counts games", () => {
    const answer = JSON.parse(readSyncFixture("viola/calendar-full.json")) as { total: number; shown: number; items: unknown[] };
    const twice = [...answer.items, answer.items[0]];
    const list = (total: number) => {
      const reading = readViolaList(parseViolaCalendar(JSON.stringify({ ...answer, items: twice, total, shown: twice.length }), { seasonId: "9" }));
      assert.ok(reading.kind === "read");
      return [reading.list, reading.rows.length];
    };
    assert.deepEqual(list(twice.length), ["full", answer.items.length]);
    assert.deepEqual(list(answer.items.length), ["partial", answer.items.length]);
  });

  test("one number with different data keeps its first row and makes the list partial", () => {
    const full = parseViolaCalendar(readSyncFixture("viola/calendar-full.json"), { seasonId: "9" });
    assert.ok(full.kind === "ok");
    const [row] = full.data.rows;
    const reading = readViolaList({ ...full, data: { ...full.data, rows: [row, { ...row, sequence: 1, venueText: "Cita halle" }] } });
    assert.ok(reading.kind === "read");
    assert.deepEqual([reading.list, reading.problems, reading.rows], ["partial", [`atkārtots numurs ${row.externalId}`], [row]]);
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
