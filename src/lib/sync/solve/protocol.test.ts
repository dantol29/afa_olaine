import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { emptyRows, hoursAfter, knownGame, OPPONENT, player, protocol, BLACK } from "../../../../test/sync-builders";
import { whoGameKey } from "../keys";
import type { ObservedEvent, ObservedLineupRow, ProtocolRows, SideMatch } from "../types";
import {
  buildProtocol, canonicalProtocol, isProtocolComplete, needsProtocolRead, NO_ANSWERS, occurrenceKey, questionKey,
  type ProtocolPeopleContext,
} from "./protocol";

const SIDES: [SideMatch, SideMatch] = [{ kind: "entry", entryId: BLACK.entryId }, { kind: "opponent", opponentId: OPPONENT.id }];
const players = [player(11, "Jānis Ozoliņš", "2011-01-01", { externalIds: [{ sourceType: "lff", value: "511" }] }), player(12, "Kārlis Paraugs", "2011-02-02")];

function ctx(over: Partial<ProtocolPeopleContext> = {}): ProtocolPeopleContext {
  return {
    sourceType: "lff", snapshot: { players, staff: [], entryRosters: new Map() },
    context: { rosterRows: new Map(), rosterListed: new Map() }, answers: NO_ANSWERS, ...over,
  };
}
const event = (sequence: number, over: Partial<ObservedEvent> = {}): ObservedEvent => ({
  kind: "goal", side: "home", minute: null, addedMinutes: null, second: null, sequence, player: { name: "Ivars Nezināms", personId: null }, secondPlayer: null, ...over,
});
const lineup = (sequence: number, name: string, personId: string | null, number: number): ObservedLineupRow => ({
  side: "home", sequence, number, person: { name, personId }, isStarter: true, isCaptain: false, isGoalkeeper: false,
});

describe("buildProtocol", () => {
  test("two goals without a minute written the same way: both kept, two questions numbered 0 and 1", () => {
    const built = buildProtocol(protocol({ events: [event(2), event(5)] }), SIDES, ctx());
    assert.equal(built.rows.events.length, 2);
    assert.deepEqual(built.rows.events.map((row) => [row.playerId, row.playerName]), [[null, "Ivars Nezināms"], [null, "Ivars Nezināms"]]);
    assert.deepEqual(built.questions.map((question) => question.occurrence.n), [0, 1]);
    const keys = built.questions.map((question) => questionKey(30, question));
    assert.equal(new Set(keys).size, 2);
  });

  test("our player by the source number; an opponent's people stay text without questions", () => {
    const built = buildProtocol(protocol({ events: [
      event(1, { player: { name: "J. Ozoliņš", personId: "511" } }),
      event(2, { side: "away", player: { name: "Svešais Spēlētājs", personId: "999" } }),
    ] }), SIDES, ctx());
    assert.deepEqual(built.rows.events.map((row) => [row.side, row.playerId, row.playerName]), [["home", 11, null], ["away", null, "Svešais Spēlētājs"]]);
    assert.deepEqual(built.questions, []);
  });

  test("an unknown lineup row is deferred into its question; an event without a side is deferred with a side question", () => {
    const built = buildProtocol(protocol({
      events: [event(1, { side: null, kind: "missed_penalty" })],
      lineups: [lineup(0, "Jānis Ozoliņš", "511", 7), lineup(1, "Ivars Nezināms", null, 9), { ...lineup(2, "Pretinieks Viens", null, 3), side: "away" }],
    }), SIDES, ctx());
    assert.deepEqual(built.rows.lineups.map((row) => row.playerId), [11]);
    assert.deepEqual(built.deferred.map((row) => row.rowKind).sort(), ["event", "lineup"]);
    assert.deepEqual(built.questions.map((question) => question.kind).sort(), ["side_unknown", "unknown_person"]);
    assert.ok(built.questions.find((question) => question.kind === "unknown_person")!.deferred);
  });

  test("an applied answer is carried to the same occurrence, also when an unrelated row is added before it", () => {
    const first = buildProtocol(protocol({ events: [event(2), event(5)] }), SIDES, ctx());
    const answered = first.questions[1].occurrence;
    const answers = { who: new Map([[occurrenceKey(answered), 12]]), side: new Map() };
    const again = buildProtocol(protocol({ events: [event(0, { minute: 3, player: { name: "J. Ozoliņš", personId: "511" } }), event(3), event(6)] }), SIDES, ctx({ answers }));
    assert.deepEqual(again.rows.events.map((row) => row.playerId), [11, null, 12]);
    assert.deepEqual(again.questions.map((question) => whoGameKey(30, question.occurrence)), [whoGameKey(30, first.questions[0].occurrence)]);
  });

  test("an applied side answer stores the deferred event on that side", () => {
    const first = buildProtocol(protocol({ events: [event(1, { side: null })] }), SIDES, ctx());
    const answers = { who: new Map(), side: new Map([[occurrenceKey(first.questions[0].occurrence, "side"), { side: "home" as const, personId: 12 }]]) };
    const again = buildProtocol(protocol({ events: [event(1, { side: null })] }), SIDES, ctx({ answers }));
    assert.deepEqual(again.rows.events.map((row) => [row.side, row.playerId]), [["home", 12]]);
    assert.deepEqual(again.deferred, []);
  });

  test("one person on two lineup rows: both are questions, in either order", () => {
    for (const rows of [[lineup(0, "Jānis Ozoliņš", "511", 7), lineup(1, "Jānis Ozoliņš", "511", 8)], [lineup(1, "Jānis Ozoliņš", "511", 8), lineup(0, "Jānis Ozoliņš", "511", 7)]]) {
      const built = buildProtocol(protocol({ lineups: rows }), SIDES, ctx());
      assert.deepEqual(built.rows.lineups, []);
      assert.equal(built.questions.length, 2);
    }
  });
});

describe("buildProtocol: staff", () => {
  const staff = [{ id: 31, name: "Treneris Paraugs", nameVariants: [], externalIds: [] }];
  const coach = (sequence: number, roleText: string) => ({ side: "home" as const, sequence, name: "Treneris Paraugs", roleText });

  test("a second coach row naming the same staff member is a question, not dropped; answered with the same person it is a repeat", () => {
    const observed = protocol({ coaches: [coach(1, "Galvenais treneris"), coach(2, "Trenera palīgs")] });
    const built = buildProtocol(observed, SIDES, ctx({ snapshot: { players, staff, entryRosters: new Map() } }));
    assert.deepEqual(built.rows.staff, [{ side: "home", staffId: 31, roleText: "Galvenais treneris" }]);
    assert.deepEqual(built.questions.map((question) => [question.kind, question.content.rowKind, question.candidates.map((candidate) => candidate.id)]), [["unknown_person", "staff", [31]]]);
    assert.equal(built.deferred.length, 1);
    const answers = { who: new Map([[occurrenceKey(built.questions[0].occurrence), 31]]), side: new Map() };
    const answered = buildProtocol(observed, SIDES, ctx({ snapshot: { players, staff, entryRosters: new Map() }, answers }));
    assert.deepEqual([answered.rows.staff.length, answered.questions.length, answered.deferred.length], [1, 0, 0]);
  });
});

describe("canonicalProtocol", () => {
  test("shifted sequence numbers and another lineup order are no change; another author is", () => {
    const rows = (sequence: number, playerId: number, lineupOrder: number[]): ProtocolRows => ({
      events: [{ kind: "goal", side: "home", playerId, playerName: null, secondPlayerId: null, secondPlayerName: null, minute: 5, addedMinutes: null, second: null, sequence }],
      lineups: lineupOrder.map((id) => ({ side: "home" as const, playerId: id, number: id, isStarter: true, isCaptain: false, isGoalkeeper: false })),
      staff: [], referees: [{ name: "Tiesnesis Viens", roleText: "Galvenais" }],
    });
    assert.equal(canonicalProtocol(rows(3, 11, [11, 12])), canonicalProtocol(rows(4, 11, [12, 11])));
    assert.notEqual(canonicalProtocol(rows(3, 11, [11, 12])), canonicalProtocol(rows(3, 12, [11, 12])));
  });
});

describe("isProtocolComplete", () => {
  const goal = (playerId: number, side: "home" | "away" = "home") => ({ kind: "goal" as const, side, playerId, playerName: null, secondPlayerId: null, secondPlayerName: null, minute: 5, addedMinutes: null, second: null, sequence: 1 });
  const card = { ...goal(11), kind: "yellow" as const };
  const line = (playerId: number) => ({ side: "home" as const, playerId, number: null, isStarter: null, isCaptain: false, isGoalkeeper: false });
  const base = { deferred: [], storedDeferred: [], feedMissing: false, technical: false };

  test("0:0 without the lineups stored before: incomplete", () => {
    assert.equal(isProtocolComplete({ ...base, rows: emptyRows(), stored: { ...emptyRows(), lineups: [line(11)] }, score: { home: 0, away: 0 } }), false);
  });
  test("1:0 without the card stored before: incomplete", () => {
    assert.equal(isProtocolComplete({ ...base, rows: { ...emptyRows(), events: [goal(11)] }, stored: { ...emptyRows(), events: [goal(11), card] }, score: { home: 1, away: 0 } }), false);
  });
  test("another author of the same goal: complete", () => {
    assert.equal(isProtocolComplete({ ...base, rows: { ...emptyRows(), events: [goal(12)] }, stored: { ...emptyRows(), events: [goal(11)] }, score: { home: 1, away: 0 } }), true);
  });
  test("goals not matching the score: incomplete, except a technical result, no score or no feed", () => {
    const input = { ...base, rows: { ...emptyRows(), events: [goal(11)] }, stored: emptyRows(), score: { home: 3, away: 0 } };
    assert.equal(isProtocolComplete(input), false);
    assert.equal(isProtocolComplete({ ...input, technical: true }), true);
    assert.equal(isProtocolComplete({ ...input, score: null }), true);
    assert.equal(isProtocolComplete({ ...input, rows: emptyRows(), feedMissing: true }), true);
  });
  test("deferred rows count on both sides", () => {
    const deferredLine = { rowKind: "lineup" as const, row: { side: "home" as const, number: 9, isStarter: null, isCaptain: false, isGoalkeeper: false, name: "Ivars Nezināms", personId: null } };
    assert.equal(isProtocolComplete({ ...base, rows: emptyRows(), deferred: [deferredLine], stored: { ...emptyRows(), lineups: [line(11)] }, score: null }), true);
    assert.equal(isProtocolComplete({ ...base, rows: { ...emptyRows(), lineups: [line(11)] }, stored: { ...emptyRows(), lineups: [line(11)] }, storedDeferred: [deferredLine], score: null }), false);
  });
});

describe("needsProtocolRead", () => {
  const game = knownGame({ protocol: { ...emptyRows(), referees: [{ name: "T", roleText: null }] }, row: { homeScore: 1, awayScore: 0 } });
  test("new games, empty protocols, the last 14 days and a changed score", () => {
    assert.equal(needsProtocolRead({ score: null }, null, 0), true);
    assert.equal(needsProtocolRead({ score: { home: 1, away: 0 } }, { ...game, protocol: emptyRows() }, hoursAfter("2026-05-02", "10:00", 24 * 30)), true);
    assert.equal(needsProtocolRead({ score: { home: 1, away: 0 } }, game, hoursAfter("2026-05-02", "10:00", 24 * 13)), true);
    assert.equal(needsProtocolRead({ score: { home: 1, away: 0 } }, game, hoursAfter("2026-05-02", "10:00", 24 * 15)), false);
    assert.equal(needsProtocolRead({ score: { home: 2, away: 0 } }, game, hoursAfter("2026-05-02", "10:00", 24 * 15)), true);
  });
});
