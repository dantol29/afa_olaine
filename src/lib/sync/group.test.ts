import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  BLACK, blackSide, knownGame, observed, OPPONENT, opponentSide, ORANGE, orangeSide, OTHER_OPPONENT, permutations, readOk, side, snapshot,
} from "../../../test/sync-builders";
import { groupObservations } from "./group";
import { buildRunContext } from "./plan";
import type { ConnectionRead, GameGroup, StoredProposal, SyncSnapshot } from "./types";

function groups(reads: ConnectionRead[], data: SyncSnapshot = snapshot()): GameGroup[] {
  return groupObservations(reads, data, buildRunContext(reads, data));
}
const brief = (list: GameGroup[]) => list.map((group) => ({
  key: group.key, gameId: group.gameId, question: group.question ?? null, connections: group.connections,
  observations: group.observations.map((observation) => `${observation.game.sourceId}:${observation.game.time}`),
}));

describe("groupObservations", () => {
  test("the same pair on one day at 10:00 and 16:00 without numbers: two games", () => {
    const result = groups([readOk(BLACK.sourceId, [observed({ externalId: null, time: "10:00" }), observed({ externalId: null, time: "16:00" })])]);
    assert.deepEqual(brief(result).map((group) => [group.key, group.question]), [
      ["new:lff|2026-05-02|10:00|e1-o50", null], ["new:lff|2026-05-02|16:00|e1-o50", null],
    ]);
  });

  test("the same time twice in one read: one group with a «same time» question, both rows kept", () => {
    const result = groups([readOk(BLACK.sourceId, [observed({ externalId: null }), observed({ externalId: null, venueText: "Demo halle" })])]);
    assert.equal(result.length, 1);
    assert.equal(result[0].question, "sameTime");
    assert.equal(result[0].observations.length, 2);
  });

  const oneGameAnswer = (sourceId: number): StoredProposal => ({
    id: 1, sourceId, gameId: null, kind: "same_time", subjectKey: "newgame:2026-05-02|10:00|e1-o50", status: "applied",
    before: { identical: true }, after: { observations: [{ sourceId }, { sourceId }] }, answerPersonId: null, answerSide: null,
  });
  const twins = [observed({ externalId: null }), observed({ externalId: null })];

  test("identical rows without a number are a «same time» question until answered «one game»", () => {
    assert.deepEqual(brief(groups([readOk(BLACK.sourceId, twins)])).map((group) => [group.question, group.observations.length]), [["sameTime", 2]]);
    // Answered for another connection only: still asked.
    const other = snapshot({ proposals: [oneGameAnswer(ORANGE.sourceId)] });
    assert.equal(groups([readOk(BLACK.sourceId, twins)], other)[0].question, "sameTime");
  });

  test("after «one game» identical rows are one observation; rows that differ are asked again", () => {
    const data = snapshot({
      proposals: [oneGameAnswer(BLACK.sourceId)],
      games: [knownGame({ id: 7, links: [{ sourceId: BLACK.sourceId, externalId: null, url: null }] })],
    });
    assert.deepEqual(brief(groups([readOk(BLACK.sourceId, twins)], data)).map((group) => [group.gameId, group.question, group.observations.length]), [[7, null, 1]]);
    const differing = [observed({ externalId: null }), observed({ externalId: null, venueText: "Demo halle" })];
    assert.deepEqual(groups([readOk(BLACK.sourceId, differing)], data).flatMap((group) => group.question ?? []), ["sameTime"]);
  });

  test("Black's number equal to Orange's: one group with both connections", () => {
    const shared = (sourceId: number) => observed({ sourceId, home: blackSide(), away: orangeSide() });
    const result = groups([readOk(BLACK.sourceId, [shared(BLACK.sourceId)]), readOk(ORANGE.sourceId, [shared(ORANGE.sourceId)])]);
    assert.deepEqual(brief(result), [{ key: "new:lff|9001", gameId: null, question: null, connections: [101, 102], observations: ["101:10:00", "102:10:00"] }]);
  });

  test("a known link of any connection of the type with that number is that game; another type's number is not", () => {
    const data = snapshot({ games: [knownGame({ id: 7, links: [{ sourceId: ORANGE.sourceId, externalId: "9001", url: null }] })] });
    assert.deepEqual(brief(groups([readOk(BLACK.sourceId, [observed()])], data))[0].gameId, 7);
    // The same number from a Viola connection of the same entry: LFF's link does not count; same date and sides — a question.
    const violaData = snapshot({
      connections: [...snapshot().connections, { ...snapshot().connections[0], sourceId: 103, type: "viola", links: {} }],
      games: [knownGame({ id: 7 })],
    });
    const [viola] = groups([readOk(103, [observed({ sourceId: 103, sourceType: "viola" })])], violaData);
    assert.equal(viola.gameId, null);
    assert.equal(viola.question, "sameGame");
  });

  test("a number the admin deleted (sync_ignored_games) is dropped: no group, no question; linked again by hand, it is that game", () => {
    const ignored = snapshot({ ignoredNumbers: new Set(["lff|9001"]), games: [knownGame({ id: 8, links: [], row: { startTime: "12:30" } })] });
    assert.deepEqual(groups([readOk(BLACK.sourceId, [observed()])], ignored), [], "no new game and no «is it this game?» about the manual one");
    // Another type's number, and a row without a number, are not dropped.
    assert.equal(groups([readOk(BLACK.sourceId, [observed()])], snapshot({ ignoredNumbers: new Set(["viola|9001"]) }))[0].key, "new:lff|9001");
    assert.equal(groups([readOk(BLACK.sourceId, [observed({ externalId: null })])], snapshot({ ignoredNumbers: new Set(["lff|9001"]) })).length, 1);
    const relinked = snapshot({ ignoredNumbers: new Set(["lff|9001"]), games: [knownGame({ id: 7, links: [{ sourceId: ORANGE.sourceId, externalId: "9001", url: null }] })] });
    assert.equal(groups([readOk(BLACK.sourceId, [observed()])], relinked)[0].gameId, 7);
  });

  test("known limit: a Viola number is remembered by source type only, so another Viola connection's row of that number is dropped too", () => {
    const violaA = { ...snapshot().connections[0], sourceId: 103, type: "viola" as const, links: {} };
    const violaB = { ...snapshot().connections[1], sourceId: 104, type: "viola" as const, links: {} };
    const data = snapshot({ connections: [...snapshot().connections, violaA, violaB], ignoredNumbers: new Set(["viola|500"]) });
    const row = observed({ sourceId: 104, sourceType: "viola", externalId: "500", home: blackSide(), away: orangeSide() });
    assert.deepEqual(groups([readOk(104, [row])], data), []);
  });

  test("a manual game of the same date and sides: «is it this game?», whatever its time", () => {
    const data = snapshot({ games: [knownGame({ id: 8, links: [], row: { startTime: "12:30" } })] });
    for (const externalId of ["9001", null]) {
      const [group] = groups([readOk(BLACK.sourceId, [observed({ externalId })])], data);
      assert.equal(group.question, "sameGame");
      assert.deepEqual(group.candidateGameIds, [8]);
    }
  });

  test("without a number, a game this source type linked at the same time is that game; another time is a new one", () => {
    const data = snapshot({ games: [knownGame({ id: 9, links: [{ sourceId: BLACK.sourceId, externalId: null, url: null }] })] });
    const result = groups([readOk(BLACK.sourceId, [observed({ externalId: null, time: "10:00" }), observed({ externalId: null, time: "16:00" })])], data);
    assert.deepEqual(brief(result).map((group) => [group.key, group.gameId]), [["game:9", 9], ["new:lff|2026-05-02|16:00|e1-o50", null]]);
  });

  test("a known game a fully read connection did not see gets a group without observations; a partial read does not", () => {
    const data = snapshot({ games: [knownGame({ id: 10 })] });
    assert.deepEqual(brief(groups([readOk(BLACK.sourceId, [observed({ externalId: "9002", date: "2026-05-09" })])], data)).map((group) => group.key), ["game:10", "new:lff|9002"]);
    assert.deepEqual(brief(groups([readOk(BLACK.sourceId, [observed({ externalId: "9002", date: "2026-05-09" })], { list: "partial" })], data)).map((group) => group.key), ["new:lff|9002"]);
  });

  test("rows of other teams in the list are left out", () => {
    const result = groups([readOk(BLACK.sourceId, [observed({ home: opponentSide(), away: { name: "Cits klubs", externalId: "3003", logoUrl: null } })])]);
    assert.deepEqual(result, []);
  });

  test("the order of the reads and of their rows does not change the groups", () => {
    const shared = (sourceId: number, time: string) => observed({ sourceId, externalId: null, time, home: blackSide(), away: orangeSide() });
    const black = [shared(BLACK.sourceId, "10:00"), shared(BLACK.sourceId, "16:00"), observed({ externalId: "9005" })];
    const orange = [shared(ORANGE.sourceId, "16:00"), shared(ORANGE.sourceId, "10:00")];
    const expected = JSON.stringify(brief(groups([readOk(BLACK.sourceId, black), readOk(ORANGE.sourceId, orange)])));
    for (const blackRows of permutations(black)) {
      for (const reads of permutations([readOk(BLACK.sourceId, blackRows), readOk(ORANGE.sourceId, [...orange].reverse())])) {
        assert.equal(JSON.stringify(brief(groups(reads))), expected);
      }
    }
  });
});

describe("groupObservations: home and away", () => {
  const reversedRow = { homeEntryId: null, homeOpponentId: OPPONENT.id, awayEntryId: BLACK.entryId, awayOpponentId: null };

  test("a known game by number listed the other way round: the observation is turned to the stored orientation", () => {
    const data = snapshot({ games: [knownGame({ id: 20, row: reversedRow })] });
    const [group] = groups([readOk(BLACK.sourceId, [observed({ score: { home: 3, away: 0 }, shootout: { home: 5, away: 4 } })])], data);
    assert.equal(group.gameId, 20);
    const [observation] = group.observations;
    assert.equal(observation.flipped, true);
    assert.deepEqual([observation.game.home.name, observation.game.score, observation.game.shootout], [OPPONENT.name, { home: 0, away: 3 }, { home: 4, away: 5 }]);
    assert.deepEqual(observation.sides, [{ kind: "opponent", opponentId: OPPONENT.id }, { kind: "entry", entryId: BLACK.entryId }]);
  });

  test("a known number whose other side is another known team: a question, nothing is matched", () => {
    const data = snapshot({ games: [knownGame({ id: 21 })] });
    const result = groups([readOk(BLACK.sourceId, [observed({ away: side(OTHER_OPPONENT.name, OTHER_OPPONENT.clubId) })])], data);
    const question = result.find((group) => group.question !== undefined)!;
    assert.deepEqual([question.gameId, question.question, question.candidateGameIds], [null, "sameGame", [21]]);
    // The stored game keeps an empty group, but its number was in the list: never "missing" for Black.
    const stored = result.find((group) => group.gameId === 21)!;
    assert.deepEqual([stored.observations.length, stored.maybeSeenBy], [0, [BLACK.sourceId]]);
  });

  test("a manual game entered the other way round is a candidate marked reversed", () => {
    const data = snapshot({ games: [knownGame({ id: 22, links: [], row: reversedRow })] });
    const [group] = groups([readOk(BLACK.sourceId, [observed()])], data);
    assert.deepEqual([group.question, group.candidateGameIds, group.reversedCandidateIds], ["sameGame", [22], [22]]);
  });
});
