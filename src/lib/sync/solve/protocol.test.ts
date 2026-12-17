import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { emptyRows, hoursAfter, knownGame, OPPONENT, ORANGE, player, proposal, protocol, BLACK } from "../../../../test/sync-builders";
import { whoGameKey } from "../keys";
import type { Occurrence, ObservedEvent, ObservedLineupRow, ProtocolRows, SideMatch } from "../types";
import {
  buildProtocol, canonicalProtocol, isProtocolComplete, needsProtocolRead, NO_ANSWERS, questionKey,
  answersOf, type ProtocolPeopleContext, rowsKey, carriedAnswer,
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

/** Applied answers as `answersOf` gives them: one answer for one row. */
const oneAnswer = <Value>(occurrence: Occurrence, value: Value, kind: "who" | "side" = "who") =>
  new Map([[rowsKey(occurrence, kind), new Map([[occurrence.n, { of: occurrence.of!, value }]])]]);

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
    const answers = { who: oneAnswer(answered, 12), side: new Map() };
    const again = buildProtocol(protocol({ events: [event(0, { minute: 3, player: { name: "J. Ozoliņš", personId: "511" } }), event(3), event(6)] }), SIDES, ctx({ answers }));
    assert.deepEqual(again.rows.events.map((row) => row.playerId), [11, null, 12]);
    assert.deepEqual(again.questions.map((question) => whoGameKey(30, question.occurrence)), [whoGameKey(30, first.questions[0].occurrence)]);
  });

  test("an applied side answer stores the deferred event on that side", () => {
    const first = buildProtocol(protocol({ events: [event(1, { side: null })] }), SIDES, ctx());
    const answers = { who: new Map(), side: oneAnswer(first.questions[0].occurrence, { side: "home" as const, personId: 12 }, "side") };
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

describe("a table row with a player of each of our sides", () => {
  test("each question holds its own side's row", () => {
    const both: [SideMatch, SideMatch] = [{ kind: "entry", entryId: BLACK.entryId }, { kind: "entry", entryId: ORANGE.entryId }];
    const built = buildProtocol(protocol({ lineups: [lineup(0, "Gatis Mājnieks", null, 3), { ...lineup(0, "Uldis Viesis", null, 8), side: "away" }] }), both, ctx());
    assert.deepEqual(built.questions.map((question) => [question.content.side, question.content.number, question.deferred!.rowKind === "lineup" && question.deferred!.row.number]),
      [["home", 3, 3], ["away", 8, 8]]);
    assert.equal(new Set(built.questions.map((question) => questionKey(30, question))).size, 2);
  });
});

describe("an own goal: the author plays for the other side", () => {
  const ownGoal = (side: "home" | "away", name: string, personId: string | null) => event(1, { kind: "own_goal", side, player: { name, personId } });

  test("ours, counted for the opponent: our player is bound, or asked about", () => {
    const bound = buildProtocol(protocol({ events: [ownGoal("away", "J. Ozoliņš", "511")] }), SIDES, ctx());
    assert.deepEqual(bound.rows.events.map((row) => [row.side, row.playerId, row.playerName]), [["away", 11, null]]);
    const unknown = buildProtocol(protocol({ events: [ownGoal("away", "Ivars Nezināms", null)] }), SIDES, ctx());
    assert.deepEqual(unknown.questions.map((question) => [question.kind, question.content.side]), [["unknown_person", "away"]]);
  });

  test("the opponent's, counted for us: the name stays text and nothing is asked", () => {
    const built = buildProtocol(protocol({ events: [ownGoal("home", "J. Ozoliņš", "511")] }), SIDES, ctx());
    assert.deepEqual(built.rows.events.map((row) => [row.side, row.playerId, row.playerName]), [["home", null, "J. Ozoliņš"]]);
    assert.deepEqual(built.questions, []);
  });
});

describe("answers about rows of equal content", () => {
  const goals = (count: number) => protocol({ events: Array.from({ length: count }, (_, index) => event(index)) });
  const asked = (count: number) => buildProtocol(goals(count), SIDES, ctx()).questions.map((question) => question.occurrence);
  const applied = (id: number, occurrence: Occurrence, playerId: number) => proposal({
    id, gameId: 30, kind: "unknown_person", status: "applied", subjectKey: whoGameKey(30, occurrence), before: { version: 1, occurrence }, answerPersonId: playerId,
  });
  const authors = (count: number, ...answered: ReturnType<typeof applied>[]) =>
    buildProtocol(goals(count), SIDES, ctx({ answers: answersOf(30, answered) })).rows.events.map((row) => row.playerId);

  test("fewer rows than were answered about: carried only if every row had the same person", () => {
    const [first, second] = asked(2);
    assert.deepEqual(authors(2, applied(1, first, 11), applied(2, second, 12)), [11, 12]);
    assert.deepEqual(authors(1, applied(1, first, 11), applied(2, second, 12)), [null]);
    assert.deepEqual(authors(1, applied(1, first, 11), applied(2, second, 11)), [11]);
    assert.deepEqual(authors(1, applied(1, first, 11)), [null]);
  });

  test("an answer given after the rows got fewer replaces the old ones, also when they are more again", () => {
    const [first, second] = asked(2);
    const [only] = asked(1);
    assert.deepEqual(authors(1, applied(1, first, 11), applied(2, second, 12), applied(3, only, 12)), [12]);
    assert.deepEqual(authors(2, applied(1, first, 11), applied(2, second, 12), applied(3, only, 12)), [12, null]);
  });

  test("an answer stored without the count: the highest answered number tells how many rows there were", () => {
    const [first, second] = asked(2).map((occurrence) => ({ ...occurrence, of: undefined }));
    assert.deepEqual(authors(1, applied(1, first, 11), applied(2, second, 12)), [null]);
    assert.deepEqual(authors(2, applied(1, first, 11), applied(2, second, 12)), [11, 12]);
  });
});

describe("an answer by place when the source names one of the equal rows", () => {
  const given = (entries: [number, { of: number; value: number; named?: Record<string, number> }][]) => new Map(entries);
  const at = (n: number, of: number) => ({ rowKind: "event" as const, role: "main" as const, side: "home" as const, hash: "x", n, of });

  test("a count that changed asks again: the old answer may belong to the row now named", () => {
    assert.equal(carriedAnswer(given([[0, { of: 1, value: 7 }]]), at(0, 2), { "1": 7 }), null);
    assert.equal(carriedAnswer(given([[0, { of: 1, value: 7 }]]), at(0, 2), { "1": 8 }), null);
    assert.equal(carriedAnswer(given([[0, { of: 1, value: 7 }]]), at(0, 2), {}), 7);
  });

  test("the person named elsewhere already sits in an answer given without knowing it: asked", () => {
    assert.equal(carriedAnswer(given([[0, { of: 2, value: 7 }]]), at(0, 2), { "1": 7 }), null);
    assert.equal(carriedAnswer(given([[0, { of: 2, value: 7 }]]), at(0, 2), { "1": 8 }), 7);
  });

  test("answered while the source named it, or said by the admin for both rows: a player scoring twice keeps both", () => {
    assert.equal(carriedAnswer(given([[0, { of: 2, value: 7, named: { "1": 7 } }]]), at(0, 2), { "1": 7 }), 7);
    assert.equal(carriedAnswer(given([[0, { of: 2, value: 7 }], [1, { of: 2, value: 7 }]]), at(0, 2), { "1": 7 }), 7);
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
    const answers = { who: oneAnswer(built.questions[0].occurrence, 31), side: new Map() };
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

describe("a coach's card", () => {
  const coach = { side: "home" as const, sequence: 0, name: "Ivars Treneris", roleText: "Galvenais treneris" };
  const card = event(3, { kind: "yellow", player: { name: coach.name, personId: null } });
  const build = (rows: ObservedLineupRow[], more: ObservedEvent[] = []) =>
    buildProtocol(protocol({ coaches: [coach], events: [card, ...more], lineups: rows }), SIDES, ctx());
  const asked = (built: ReturnType<typeof build>) => built.questions.filter((question) => question.content.rowKind === "event" && question.content.name === coach.name).length;
  const other = lineup(0, "Jānis Ozoliņš", "511", 3);
  const bench = { ...lineup(1, coach.name, null, 9), isStarter: false };

  test("stays a name without a question when he is not in the line-up or stayed on the bench", () => {
    const swap = event(4, { kind: "substitution", player: { name: "Jānis Ozoliņš", personId: "511" }, secondPlayer: { name: "Kārlis Paraugs", personId: null } });
    for (const built of [build([other]), build([other, bench], [swap])]) {
      assert.equal(asked(built), 0);
      assert.deepEqual([built.rows.events[0].playerId, built.rows.events[0].playerName], [null, coach.name]);
    }
  });

  test("is asked about as a player's when he took the field or there is no line-up", () => {
    assert.equal(asked(build([other, { ...bench, isStarter: true }])), 1);
    assert.equal(asked(build([other, bench], [event(4, { kind: "substitution", player: { name: "Jānis Ozoliņš", personId: "511" }, secondPlayer: { name: coach.name, personId: null } })])), 2);
    assert.equal(asked(build([])), 1);
    assert.equal(asked(build([other, bench])), 1, "a bench without substitutions tells nothing");
  });
});
