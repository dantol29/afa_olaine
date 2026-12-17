import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  BLACK, blackSide, hoursAfter, knownGame, observed, ORANGE, orangeSide, proposal, protocol, readOk, riga, snapshot, VENUE,
  OTHER_VENUE, emptyRows,
} from "../../../../test/sync-builders";
import { planRun } from "../plan";
import type { ConnectionRead, GameDecision, ObservedGame, SyncSnapshot } from "../types";
import { decideField, FRESH_WINDOW_MS, gamePhase } from "./game";
import { REREAD_EXPIRED_MESSAGE, REREAD_EXPIRY_DAYS } from "./protocol";

const START = { date: "2026-05-02", startTime: "10:00" };
const BEFORE = riga("2026-05-01", "12:00");
const IN_WINDOW = hoursAfter(START.date, START.startTime, 3);
const AFTER_WINDOW = hoursAfter(START.date, START.startTime, 72);

describe("gamePhase", () => {
  test("before the start, within 48 h of it, after", () => {
    assert.equal(gamePhase(START, BEFORE), "before");
    assert.equal(gamePhase(START, riga(START.date, START.startTime)), "window");
    assert.equal(gamePhase(START, riga(START.date, START.startTime) + FRESH_WINDOW_MS - 1), "window");
    assert.equal(gamePhase(START, riga(START.date, START.startTime) + FRESH_WINDOW_MS), "after");
  });
});

describe("decideField: the table row by row", () => {
  const score = { home: 2, away: 1 };
  test("the same value closes open proposals about the field", () => {
    for (const field of ["date", "score", "status", "round"] as const) assert.deepEqual(decideField(field, "x", "x", true, "after"), { kind: "close" });
  });
  test("a value the source does not give changes nothing", () => {
    assert.deepEqual(decideField("score", null, score, false, "window"), { kind: "none" });
  });
  test("date, time, venue: manual — proposal; before the start and in the window — written; after — late change", () => {
    assert.deepEqual(decideField("startTime", "11:00", "10:00", true, "before"), { kind: "propose", proposal: "manual_differs" });
    assert.deepEqual(decideField("startTime", "11:00", "10:00", false, "before"), { kind: "write" });
    assert.deepEqual(decideField("venueId", 71, 70, false, "window"), { kind: "write" });
    assert.deepEqual(decideField("date", "2026-05-09", "2026-05-02", false, "after"), { kind: "propose", proposal: "late_change" });
  });
  test("score, penalties, extra time: first fill at any time; manual — proposal; before the start — nothing; window — written; after — late change", () => {
    assert.deepEqual(decideField("score", score, null, false, "after"), { kind: "write" });
    assert.deepEqual(decideField("score", score, null, true, "after"), { kind: "propose", proposal: "manual_differs" });
    assert.deepEqual(decideField("score", score, { home: 1, away: 1 }, true, "window"), { kind: "propose", proposal: "manual_differs" });
    assert.deepEqual(decideField("score", score, { home: 1, away: 1 }, false, "before"), { kind: "none" });
    assert.deepEqual(decideField("penalties", { home: 4, away: 3 }, { home: 3, away: 3 }, false, "window"), { kind: "write" });
    assert.deepEqual(decideField("score", score, { home: 1, away: 1 }, false, "after"), { kind: "propose", proposal: "late_change" });
    assert.deepEqual(decideField("extraTime", true, false, false, "after"), { kind: "write" });
  });
  test("postponed: written before the start and in the window, late change after; back to normal the same way", () => {
    assert.deepEqual(decideField("status", "postponed", "normal", false, "before"), { kind: "write" });
    assert.deepEqual(decideField("status", "postponed", "normal", false, "window"), { kind: "write" });
    assert.deepEqual(decideField("status", "postponed", "normal", false, "after"), { kind: "propose", proposal: "late_change" });
    assert.deepEqual(decideField("status", "normal", "postponed", false, "before"), { kind: "write" });
    assert.deepEqual(decideField("status", "postponed", "normal", true, "before"), { kind: "propose", proposal: "manual_differs" });
  });
  test("cancelled and technical are always a late change, the status set by the admin too", () => {
    for (const phase of ["before", "window", "after"] as const) {
      for (const manual of [false, true]) {
        assert.deepEqual(decideField("status", "technical", "normal", manual, phase), { kind: "propose", proposal: "late_change" });
        assert.deepEqual(decideField("status", "normal", "cancelled", manual, phase), { kind: "propose", proposal: "late_change" });
      }
    }
    assert.deepEqual(decideField("status", "postponed", "normal", true, "before"), { kind: "propose", proposal: "manual_differs" });
  });
  test("round and attendance: first fill, before the start and window written; manual — proposal; after — late change", () => {
    assert.deepEqual(decideField("round", "3. kārta", null, false, "after"), { kind: "write" });
    assert.deepEqual(decideField("round", "3. kārta", "2. kārta", false, "before"), { kind: "write" });
    assert.deepEqual(decideField("attendance", 120, 100, true, "window"), { kind: "propose", proposal: "manual_differs" });
    assert.deepEqual(decideField("attendance", 120, 100, false, "after"), { kind: "propose", proposal: "late_change" });
  });
});

// ---------------------------------------------------------------------------

const sharedGame = (over: Parameters<typeof knownGame>[0] = {}) => knownGame({
  id: 40, row: { homeEntryId: BLACK.entryId, awayEntryId: ORANGE.entryId, awayOpponentId: null },
  links: [{ sourceId: BLACK.sourceId, externalId: "9001", url: null }, { sourceId: ORANGE.sourceId, externalId: "9001", url: null }], ...over,
});
const sharedObservation = (sourceId: number, over: Partial<ObservedGame> = {}) => observed({ sourceId, home: blackSide(), away: orangeSide(), ...over });

function decisionOf(reads: ConnectionRead[], data: SyncSnapshot, now: number, gameId: number): GameDecision {
  const decision = planRun(reads, data, now).games.find((candidate) => candidate.gameId === gameId);
  assert.ok(decision, `no decision for game ${gameId}`);
  return decision;
}
const updates = (decision: GameDecision) => decision.writes.filter((write) => write.kind === "update");
const kinds = (decision: GameDecision) => decision.proposals.map((draft) => `${draft.sourceId}:${draft.kind}:${draft.subjectKey}`);

describe("planGroup on a known game: consent of its connections", () => {
  const data = snapshot({ games: [sharedGame()] });
  const moved = (sourceId: number) => sharedObservation(sourceId, { time: "12:00" });

  test("both read and agree: the move is written by itself (before the start)", () => {
    const decision = decisionOf([readOk(BLACK.sourceId, [moved(BLACK.sourceId)]), readOk(ORANGE.sourceId, [moved(ORANGE.sourceId)])], data, BEFORE, 40);
    assert.deepEqual(updates(decision), [{ kind: "update", fields: { startTime: "12:00" } }]);
    assert.equal(decision.actorSourceId, BLACK.sourceId);
  });

  test("one connection did not read (error or not in this run): no change and no proposal", () => {
    for (const other of [{ sourceId: ORANGE.sourceId, state: "error", error: "HTTP 503" }, { sourceId: ORANGE.sourceId, state: "notInRun" }] as ConnectionRead[]) {
      const decision = decisionOf([readOk(BLACK.sourceId, [moved(BLACK.sourceId)]), other], data, BEFORE, 40);
      assert.deepEqual(updates(decision), []);
      assert.deepEqual(decision.proposals, []);
      // Black's link is still marked seen.
      assert.deepEqual(decision.writes, [{ kind: "linkSeen", sourceId: BLACK.sourceId, url: null }]);
    }
  });

  test("a disabled connection is not a connection of the game", () => {
    const disabled = snapshot({ games: [sharedGame()], connections: [snapshot().connections[0], { ...snapshot().connections[1], enabled: false }] });
    const decision = decisionOf([readOk(BLACK.sourceId, [moved(BLACK.sourceId)])], disabled, BEFORE, 40);
    assert.deepEqual(updates(decision), [{ kind: "update", fields: { startTime: "12:00" } }]);
  });

  test("both read and disagree: a proposal per connection with every value, nothing written", () => {
    const decision = decisionOf([readOk(BLACK.sourceId, [moved(BLACK.sourceId)]), readOk(ORANGE.sourceId, [sharedObservation(ORANGE.sourceId, { time: "14:00" })])], data, BEFORE, 40);
    assert.deepEqual(updates(decision), []);
    assert.deepEqual(kinds(decision), ["101:sources_disagree:game:40|startTime", "102:sources_disagree:game:40|startTime"]);
    assert.deepEqual((decision.proposals[0].after as { values: unknown }).values, [{ sourceId: 101, value: "12:00" }, { sourceId: 102, value: "14:00" }]);
  });

  test("an undecided field keeps its open proposals (Orange failed): they are seen, not swept", () => {
    const open = [
      proposal({ id: 1, sourceId: BLACK.sourceId, gameId: 40, kind: "sources_disagree", subjectKey: "game:40|startTime" }),
      proposal({ id: 2, sourceId: BLACK.sourceId, gameId: 40, kind: "protocol_changed", subjectKey: "game:40|protocol" }),
    ];
    const decision = decisionOf([readOk(BLACK.sourceId, [moved(BLACK.sourceId)]), { sourceId: ORANGE.sourceId, state: "error", error: "x" }], snapshot({ games: [sharedGame()], proposals: open }), BEFORE, 40);
    assert.deepEqual(decision.seen.map((ref) => `${ref.kind}:${ref.subjectKey}`), ["protocol_changed:game:40|protocol", "sources_disagree:game:40|startTime"]);
    assert.deepEqual(decision.close, []);
  });

  test("one connection gives no value (no time): nothing to choose between, no proposal offers an empty value", () => {
    const decision = decisionOf([readOk(BLACK.sourceId, [moved(BLACK.sourceId)]), readOk(ORANGE.sourceId, [sharedObservation(ORANGE.sourceId, { time: null })])], data, BEFORE, 40);
    assert.deepEqual(updates(decision), []);
    assert.deepEqual(decision.proposals, []);
  });

  test("the other connection read its whole list without the game: «missing» there with where it is alive; no change", () => {
    const decision = decisionOf([readOk(BLACK.sourceId, [moved(BLACK.sourceId)]), readOk(ORANGE.sourceId, [observed({ sourceId: ORANGE.sourceId, externalId: "9100", home: orangeSide() })])], data, BEFORE, 40);
    assert.deepEqual(updates(decision), []);
    assert.deepEqual(kinds(decision), ["102:game_missing:game:40|missing"]);
    assert.deepEqual(decision.proposals[0].after, { aliveIn: [BLACK.sourceId] });
  });
});

describe("planGroup on a known game: manual edits, the window and first fill", () => {
  const scored = (score: { home: number; away: number } | null) => [readOk(BLACK.sourceId, [observed({ score })])];
  const game = (over: Parameters<typeof knownGame>[0] = {}) => snapshot({ games: [knownGame({ id: 41, ...over })] });

  test("in the window a score change is written, unless the admin set the score: then a proposal", () => {
    assert.deepEqual(updates(decisionOf(scored({ home: 2, away: 1 }), game({ row: { homeScore: 1, awayScore: 1 } }), IN_WINDOW, 41)), [{ kind: "update", fields: { homeScore: 2, awayScore: 1 } }]);
    const manual = decisionOf(scored({ home: 2, away: 1 }), game({ row: { homeScore: 1, awayScore: 1 }, manualFields: ["score"] }), IN_WINDOW, 41);
    assert.deepEqual(updates(manual), []);
    assert.deepEqual(kinds(manual), ["101:manual_differs:game:41|score"]);
    assert.deepEqual([manual.proposals[0].before, manual.proposals[0].after], [{ home: 1, away: 1 }, { home: 2, away: 1 }]);
  });

  test("after the window: a filled score is a late change; an empty one is filled by itself", () => {
    assert.deepEqual(kinds(decisionOf(scored({ home: 2, away: 1 }), game({ row: { homeScore: 1, awayScore: 1 } }), AFTER_WINDOW, 41)), ["101:late_change:game:41|score"]);
    assert.deepEqual(updates(decisionOf(scored({ home: 2, away: 1 }), game(), AFTER_WINDOW, 41)), [{ kind: "update", fields: { homeScore: 2, awayScore: 1 } }]);
  });

  test("the source agreeing with the stored value closes open proposals about the field", () => {
    const open = proposal({ id: 5, gameId: 41, kind: "manual_differs", subjectKey: "game:41|score" });
    const decision = decisionOf(scored({ home: 1, away: 1 }), game({ row: { homeScore: 1, awayScore: 1 }, manualFields: ["score"] }), AFTER_WINDOW, 41);
    assert.deepEqual(decision.close, []);
    const withOpen = decisionOf(scored({ home: 1, away: 1 }), snapshot({ games: [knownGame({ id: 41, row: { homeScore: 1, awayScore: 1 } })], proposals: [open] }), AFTER_WINDOW, 41);
    assert.deepEqual(withOpen.close, [{ sourceId: BLACK.sourceId, subjectKey: "game:41|score", kind: "manual_differs" }]);
  });

  test("a postponement noticed 3 h after the old start is applied; a technical result only proposed", () => {
    assert.deepEqual(updates(decisionOf([readOk(BLACK.sourceId, [observed({ status: "postponed" })])], game(), IN_WINDOW, 41)), [{ kind: "update", fields: { status: "postponed" } }]);
    assert.deepEqual(kinds(decisionOf([readOk(BLACK.sourceId, [observed({ status: "technical" })])], game(), IN_WINDOW, 41)), ["101:late_change:game:41|status"]);
  });

  test("a stored technical result is not taken back by a list row without marks read without its protocol", () => {
    const technical = game({ row: { status: "technical" } });
    assert.deepEqual(kinds(decisionOf([readOk(BLACK.sourceId, [observed({ status: "normal" })])], technical, AFTER_WINDOW, 41)), []);
    assert.deepEqual(updates(decisionOf([readOk(BLACK.sourceId, [observed({ status: "normal" })])], technical, AFTER_WINDOW, 41)), []);
  });

  test("an unknown venue text changes nothing (the venue is asked about by name)", () => {
    assert.deepEqual(updates(decisionOf([readOk(BLACK.sourceId, [observed({ venueText: "Jauna halle" })])], game(), BEFORE, 41)), []);
    assert.deepEqual(updates(decisionOf([readOk(BLACK.sourceId, [observed({ venueText: OTHER_VENUE.name })])], game(), BEFORE, 41)), [{ kind: "update", fields: { venueId: OTHER_VENUE.id } }]);
  });
});

describe("planGroup on a known game: the protocol", () => {
  const goal = (sequence: number, name: string, personId: string | null) => ({
    kind: "goal" as const, side: "home" as const, minute: 10 + sequence, addedMinutes: null, second: null, sequence, player: { name, personId }, secondPlayer: null,
  });
  const read = (events: ReturnType<typeof goal>[]) => [readOk(BLACK.sourceId, [observed({ score: { home: events.length, away: 0 }, protocol: { kind: "read", protocol: protocol({ events }) } })])];
  const stored = { ...emptyRows(), events: [{ kind: "goal" as const, side: "home" as const, playerId: null, playerName: "Ivars Nezināms", secondPlayerId: null, secondPlayerName: null, minute: 10, addedMinutes: null, second: null, sequence: 0 }] };
  const game = (over: Parameters<typeof knownGame>[0] = {}) => snapshot({ games: [knownGame({ id: 42, row: { homeScore: 1, awayScore: 0 }, protocol: stored, protocolVersion: 900, ...over })] });
  const replaced = (decision: GameDecision) => decision.writes.some((write) => write.kind === "replaceProtocol");

  test("the same protocol read again: nothing written, its question confirmed with the current version", () => {
    const decision = decisionOf(read([goal(0, "Ivars Nezināms", null)]), game(), AFTER_WINDOW, 42);
    assert.equal(replaced(decision), false);
    assert.deepEqual(updates(decision), []);
    assert.equal(decision.proposals.length, 1);
    assert.match(decision.proposals[0].subjectKey, /^who:game:42\|event\|main\|home\|[0-9a-f]+\|0$/);
    assert.deepEqual((decision.proposals[0].before as { version: number }).version, 900);
  });

  test("another author in the window: replaced by itself, the new questions take the version of the write", () => {
    const decision = decisionOf(read([goal(0, "Kārlis Cits", null)]), game(), IN_WINDOW, 42);
    assert.equal(replaced(decision), true);
    assert.equal(decision.proposals[0].versionFromWrite, true);
  });

  test("changed after the window, or edited by the admin: one «protocol changed» proposal", () => {
    assert.deepEqual(kinds(decisionOf(read([goal(0, "Kārlis Cits", null)]), game(), AFTER_WINDOW, 42)), ["101:protocol_changed:game:42|protocol"]);
    assert.deepEqual(kinds(decisionOf(read([goal(0, "Kārlis Cits", null)]), game({ protocolManual: true }), IN_WINDOW, 42)), ["101:protocol_changed:game:42|protocol"]);
  });

  test("an empty protocol is filled by itself at any time; one the admin cleared is not", () => {
    assert.equal(replaced(decisionOf(read([goal(0, "Kārlis Cits", null)]), game({ protocol: emptyRows() }), AFTER_WINDOW, 42)), true);
    assert.equal(replaced(decisionOf(read([goal(0, "Kārlis Cits", null)]), game({ protocol: emptyRows(), protocolManual: true }), AFTER_WINDOW, 42)), false);
  });

  test("in the window an incomplete protocol (goals not matching the score) is only proposed", () => {
    const incomplete = [readOk(BLACK.sourceId, [observed({ score: { home: 2, away: 0 }, protocol: { kind: "read", protocol: protocol({ events: [goal(0, "Kārlis Cits", null)] }) } })])];
    const decision = decisionOf(incomplete, game({ row: { homeScore: 2, awayScore: 0 } }), IN_WINDOW, 42);
    assert.equal(replaced(decision), false);
    assert.deepEqual(kinds(decision), ["101:protocol_changed:game:42|protocol"]);
  });

  test("a protocol not read in this run (skipped or unread) keeps the open questions of the stored version as seen", () => {
    const open = proposal({ id: 6, gameId: 42, kind: "unknown_person", subjectKey: "who:game:42|event|main|home|x|0" });
    const decision = decisionOf([readOk(BLACK.sourceId, [observed({ score: { home: 1, away: 0 }, protocol: { kind: "unread", reason: "partial: 1" } })])], snapshot({ games: game().games, proposals: [open] }), IN_WINDOW, 42);
    assert.deepEqual(decision.seen, [{ sourceId: BLACK.sourceId, subjectKey: open.subjectKey, kind: "unknown_person" }]);
  });
});

describe("planGroup on a known game: «read again» after «Tā ir mūsu komanda»", () => {
  const DAY = 24 * 3600 * 1000;
  const LONG_AFTER = AFTER_WINDOW + 20 * DAY;
  const goal = (sequence: number, name: string) => ({
    kind: "goal" as const, side: "home" as const, minute: 10 + sequence, addedMinutes: null, second: null, sequence, player: { name, personId: null }, secondPlayer: null,
  });
  const readProtocol = (sourceId: number, names: string[], score = names.length) => observed({
    sourceId, score: { home: score, away: 0 }, protocol: { kind: "read", protocol: protocol({ events: names.map((name, index) => goal(index, name)) }) },
  });
  const stored = { ...emptyRows(), events: [{ kind: "goal" as const, side: "home" as const, playerId: null, playerName: "Ivars Nezināms", secondPlayerId: null, secondPlayerName: null, minute: 10, addedMinutes: null, second: null, sequence: 0 }] };
  const reread = (gameId: number, requestedAt: number, sourceId: number = BLACK.sourceId) => proposal({
    id: 77, sourceId, gameId, kind: "reread", subjectKey: `game:${gameId}|reread`, after: { opponentId: 5, entryId: BLACK.entryId, requestedAt },
  });
  const data = (requestedAt: number) => snapshot({
    games: [knownGame({ id: 42, row: { homeScore: 1, awayScore: 0 }, protocol: stored, protocolVersion: 900 })], proposals: [reread(42, requestedAt)],
  });
  const replaced = (decision: GameDecision) => decision.writes.some((write) => write.kind === "replaceProtocol");
  const rereadRef = { sourceId: BLACK.sourceId, subjectKey: "game:42|reread", kind: "reread" };

  test("a complete protocol long after the game is written by itself and the «read again» closed as applied", () => {
    const decision = decisionOf([readOk(BLACK.sourceId, [readProtocol(BLACK.sourceId, ["Kārlis Cits"])])], data(LONG_AFTER - DAY), LONG_AFTER, 42);
    assert.equal(replaced(decision), true);
    assert.deepEqual(decision.applied, [rereadRef]);
    assert.equal(decision.expired, undefined);
  });

  test("an incomplete protocol (goals not matching the score) is only proposed; the «read again» is still done", () => {
    const scoredTwo = snapshot({
      games: [knownGame({ id: 42, row: { homeScore: 2, awayScore: 0 }, protocol: stored, protocolVersion: 900 })], proposals: [reread(42, LONG_AFTER - DAY)],
    });
    const decision = decisionOf([readOk(BLACK.sourceId, [readProtocol(BLACK.sourceId, ["Kārlis Cits"], 2)])], scoredTwo, LONG_AFTER, 42);
    assert.equal(replaced(decision), false);
    assert.deepEqual(kinds(decision), ["101:protocol_changed:game:42|protocol"]);
    assert.deepEqual(decision.applied, [rereadRef]);
  });

  test("two connections give different protocols: a «sources disagree» per connection, nothing written, the «read again» done", () => {
    const shared = snapshot({ games: [sharedGame({ protocol: stored, protocolVersion: 900, row: { homeEntryId: BLACK.entryId, awayEntryId: ORANGE.entryId, awayOpponentId: null, homeScore: 1, awayScore: 0 } })], proposals: [reread(40, LONG_AFTER - DAY)] });
    const reads = [
      readOk(BLACK.sourceId, [sharedObservation(BLACK.sourceId, { score: { home: 1, away: 0 }, protocol: { kind: "read", protocol: protocol({ events: [goal(0, "Kārlis Cits")] }) } })]),
      readOk(ORANGE.sourceId, [sharedObservation(ORANGE.sourceId, { score: { home: 1, away: 0 }, protocol: { kind: "read", protocol: protocol({ events: [goal(0, "Jānis Trešais")] }) } })]),
    ];
    const decision = decisionOf(reads, shared, LONG_AFTER, 40);
    assert.equal(replaced(decision), false);
    assert.deepEqual(decision.proposals.map((draft) => draft.kind), ["sources_disagree", "sources_disagree"]);
    assert.deepEqual(decision.applied, [{ sourceId: BLACK.sourceId, subjectKey: "game:40|reread", kind: "reread" }]);
  });

  test("the protocol not read in this run: the «read again» stays open", () => {
    const unread = observed({ score: { home: 1, away: 0 }, protocol: { kind: "unread", reason: "partial: 1" } });
    const decision = decisionOf([readOk(BLACK.sourceId, [unread])], data(LONG_AFTER - DAY), LONG_AFTER, 42);
    assert.equal(decision.applied, undefined);
    assert.equal(decision.expired, undefined);
  });

  test(`after ${REREAD_EXPIRY_DAYS} days it is closed as outdated (with a note) instead, and the stored protocol stays`, () => {
    const requestedAt = LONG_AFTER - (REREAD_EXPIRY_DAYS + 1) * DAY;
    const decision = decisionOf([readOk(BLACK.sourceId, [readProtocol(BLACK.sourceId, ["Kārlis Cits"])])], data(requestedAt), LONG_AFTER, 42);
    assert.equal(replaced(decision), false);
    assert.deepEqual(kinds(decision), ["101:protocol_changed:game:42|protocol"]);
    assert.equal(decision.applied, undefined);
    assert.deepEqual(decision.expired, [rereadRef]);
    assert.match(REREAD_EXPIRED_MESSAGE, new RegExp(`${REREAD_EXPIRY_DAYS} dienās`));
  });
});

describe("planGroup on a new game", () => {
  test("known sides, venue and time: created with a link, first fill of the score and protocol", () => {
    const plan = planRun([readOk(BLACK.sourceId, [observed({ score: { home: 1, away: 0 }, protocolUrl: "https://lff.lv/speles/x-9001/", protocol: { kind: "read", protocol: protocol({ events: [{ kind: "goal", side: "home", minute: 3, addedMinutes: null, second: null, sequence: 0, player: { name: "Ivars Nezināms", personId: null }, secondPlayer: null }] }) } })])], snapshot(), AFTER_WINDOW);
    const [decision] = plan.games;
    assert.deepEqual(decision.writes.map((write) => write.kind), ["create", "linkAdd", "replaceProtocol"]);
    const create = decision.writes[0] as Extract<GameDecision["writes"][number], { kind: "create" }>;
    assert.deepEqual([create.values.homeEntryId, create.values.awayOpponentId, create.values.venueId, create.values.homeScore], [BLACK.entryId, 50, VENUE.id, 1]);
    assert.deepEqual(decision.basis, { kind: "new", sourceIds: [101], date: "2026-05-02", sides: [{ kind: "entry", entryId: 1 }, { kind: "opponent", opponentId: 50 }], links: [{ sourceId: 101, externalId: "9001" }] });
    assert.equal(decision.proposals[0].newGameKey?.kind, "who");
    assert.equal(decision.proposals[0].subjectKey, "");
  });

  test("no time, no venue, or connections that disagree: a question and no game", () => {
    const ask = (reads: ConnectionRead[]) => planRun(reads, snapshot(), BEFORE).games.map((decision) => [decision.writes.length, ...kinds(decision)]);
    assert.deepEqual(ask([readOk(BLACK.sourceId, [observed({ time: null })])]), [[0, "101:no_time:newgame:lff|9001"]]);
    assert.deepEqual(ask([readOk(BLACK.sourceId, [observed({ venueText: null })])]), [[0, "101:no_venue:newgame:lff|9001"]]);
    const shared = (sourceId: number, venueText: string) => sharedObservation(sourceId, { venueText });
    assert.deepEqual(ask([readOk(BLACK.sourceId, [shared(BLACK.sourceId, VENUE.name)]), readOk(ORANGE.sourceId, [shared(ORANGE.sourceId, OTHER_VENUE.name)])]), [[0, "101:new_game_variant:newgame:lff|9001"]]);
  });

  test("the same time twice without a number: one «same time» question", () => {
    const plan = planRun([readOk(BLACK.sourceId, [observed({ externalId: null }), observed({ externalId: null, venueText: OTHER_VENUE.name })])], snapshot(), BEFORE);
    assert.deepEqual(plan.games.map(kinds), [["101:same_time:newgame:2026-05-02|10:00|e1-o50"]]);
    assert.equal((plan.games[0].proposals[0].after as { observations: unknown[] }).observations.length, 2);
  });
});

describe("planGroup: a disagreement whose value was withdrawn", () => {
  const open = (id: number, sourceId: number, field: string, value: unknown) => proposal({
    id, sourceId, gameId: 40, kind: "sources_disagree", subjectKey: `game:40|${field}`, after: { value, values: [] },
  });
  const data = snapshot({ games: [sharedGame()], proposals: [open(1, BLACK.sourceId, "startTime", "13:00"), open(2, ORANGE.sourceId, "startTime", "14:00")] });
  const refs = (list: GameDecision["close"]) => list.map((ref) => `${ref.sourceId}:${ref.subjectKey}`);
  const both = (black: Partial<ObservedGame>, orange: Partial<ObservedGame>) => [
    readOk(BLACK.sourceId, [sharedObservation(BLACK.sourceId, black)]), readOk(ORANGE.sourceId, [sharedObservation(ORANGE.sourceId, orange)]),
  ];

  test("read whole: the connection that went back to the stored time has its variant closed, the other is asked again", () => {
    const decision = decisionOf(both({ time: "10:00" }, { time: "14:00" }), data, BEFORE, 40);
    assert.deepEqual(kinds(decision), ["102:sources_disagree:game:40|startTime"]);
    assert.deepEqual(refs(decision.close), ["101:game:40|startTime"]);
    assert.deepEqual(decision.seen, []);
  });

  test("read whole, the connection gives no time now: its variant is closed, the one still given waits", () => {
    const decision = decisionOf(both({ time: null }, { time: "14:00" }), data, BEFORE, 40);
    assert.deepEqual(refs(decision.close), ["101:game:40|startTime"]);
    assert.deepEqual(refs(decision.seen), ["102:game:40|startTime"]);
  });

  test("not read whole: both variants wait", () => {
    const decision = decisionOf([readOk(ORANGE.sourceId, [sharedObservation(ORANGE.sourceId, { time: "14:00" })]), { sourceId: BLACK.sourceId, state: "error", error: "x" }], data, BEFORE, 40);
    assert.deepEqual(decision.close, []);
    assert.deepEqual(refs(decision.seen), ["101:game:40|startTime", "102:game:40|startTime"]);
  });

  test("a field that needs no consent (round) keeps its open proposals while the connections disagree", () => {
    const rounds = snapshot({ games: [sharedGame()], proposals: [proposal({ id: 3, gameId: 40, kind: "late_change", subjectKey: "game:40|round", after: "1. kārta" })] });
    const decision = decisionOf(both({ round: "2. kārta" }, { round: "3. kārta" }), rounds, BEFORE, 40);
    assert.deepEqual(decision.close, []);
    assert.deepEqual(refs(decision.seen), ["101:game:40|round"]);
  });
});

describe("planGroup on a known game: rows waiting for their person", () => {
  const goal = { kind: "goal" as const, side: "home" as const, minute: 10, addedMinutes: null, second: null, sequence: 0, player: { name: "Ivars Nezināms", personId: null }, secondPlayer: null };
  const stored = { ...emptyRows(), events: [{ kind: "goal" as const, side: "home" as const, playerId: null, playerName: "Ivars Nezināms", secondPlayerId: null, secondPlayerName: null, minute: 10, addedMinutes: null, second: null, sequence: 0 }] };
  const lineupRow = (name: string) => ({ side: "home" as const, number: 9, isStarter: true, isCaptain: false, isGoalkeeper: false, sequence: 0, person: { name, personId: null } });
  const waiting = { rowKind: "lineup", row: { side: "home", number: 9, isStarter: true, isCaptain: false, isGoalkeeper: false, name: "Toms Nezināmais", personId: null } };
  const question = proposal({ id: 6, gameId: 42, kind: "unknown_person", subjectKey: "who:game:42|lineup|main|home|x|0", after: { deferred: waiting } });
  const data = (proposals: SyncSnapshot["proposals"]) => snapshot({
    games: [knownGame({ id: 42, row: { homeScore: 1, awayScore: 0 }, protocol: stored, protocolVersion: 900 })], proposals,
  });
  const read = (lineups: ReturnType<typeof lineupRow>[], referees: { name: string; roleText: string; sequence: number }[] = []) => [readOk(BLACK.sourceId, [
    observed({ score: { home: 1, away: 0 }, protocol: { kind: "read", protocol: protocol({ events: [goal], lineups, referees }) } }),
  ])];
  type After = { questions: { kind: string; deferred: { rowKind: string } | null }[]; deferred: unknown[] };

  test("«protocol changed» carries the questions of the offered protocol and the rows waiting now", () => {
    const decision = decisionOf(read([lineupRow("Jauns Nezināmais")], [{ name: "Cits Tiesnesis", roleText: "galvenais", sequence: 0 }]), data([question]), AFTER_WINDOW, 42);
    const [changed] = decision.proposals;
    assert.equal(changed.kind, "protocol_changed");
    assert.deepEqual((changed.before as { deferred: unknown[] }).deferred, [waiting]);
    const after = changed.after as After;
    assert.deepEqual(after.questions.map((asked) => [asked.kind, asked.deferred?.rowKind ?? null]), [["unknown_person", null], ["unknown_person", "lineup"]]);
    // Only what stays the same from run to run: a rejection remembers the whole of it.
    assert.deepEqual(Object.keys(after.questions[0]).sort(), ["content", "deferred", "kind", "occurrence"]);
  });

  test("only a row waiting for its person left the source: proposed, in the window too, and its question stays", () => {
    for (const now of [IN_WINDOW, AFTER_WINDOW]) {
      const decision = decisionOf(read([]), data([question]), now, 42);
      assert.equal(decision.writes.some((write) => write.kind === "replaceProtocol"), false);
      assert.deepEqual(decision.proposals.map((draft) => draft.kind), ["protocol_changed"]);
      assert.deepEqual(decision.close, []);
      assert.deepEqual(decision.seen.map((ref) => ref.subjectKey), [question.subjectKey]);
    }
  });

  test("the same rows waiting, or one more: the same protocol, only its questions", () => {
    const same = decisionOf(read([lineupRow("Toms Nezināmais")]), data([question]), AFTER_WINDOW, 42);
    assert.deepEqual(same.proposals.map((draft) => draft.kind), ["unknown_person", "unknown_person"]);
    const more = decisionOf(read([lineupRow("Toms Nezināmais")]), data([]), AFTER_WINDOW, 42);
    assert.deepEqual(more.proposals.map((draft) => draft.kind), ["unknown_person", "unknown_person"]);
  });

  test("a waiting event whose place in the source shifted is the same row", () => {
    const event = { rowKind: "event", row: { kind: "goal", side: null, playerId: null, playerName: "Bez Puses", secondPlayerId: null, secondPlayerName: null, minute: 50, addedMinutes: null, second: null, sequence: 4 } };
    const sideQuestion = proposal({ id: 7, gameId: 42, kind: "side_unknown", subjectKey: "side:game:42|event|main|null|x|0", after: { deferred: event } });
    const reads = [readOk(BLACK.sourceId, [observed({ score: { home: 1, away: 0 }, protocol: { kind: "read", protocol: protocol({ events: [goal, { ...goal, side: null as never, minute: 50, sequence: 1, player: { name: "Bez Puses", personId: null } }] }) } })])];
    const decision = decisionOf(reads, data([sideQuestion]), AFTER_WINDOW, 42);
    assert.equal(decision.proposals.some((draft) => draft.kind === "protocol_changed"), false);
  });
});

describe("planGroup on a new shared game: one connection says nothing about a field", () => {
  const reads = (black: Partial<ObservedGame>, orange: Partial<ObservedGame>) => [
    readOk(BLACK.sourceId, [sharedObservation(BLACK.sourceId, black)]), readOk(ORANGE.sourceId, [sharedObservation(ORANGE.sourceId, orange)]),
  ];
  const created = (decision: GameDecision) => (decision.writes.find((write) => write.kind === "create") as Extract<GameDecision["writes"][number], { kind: "create" }>).values;

  test("the known score, penalties and round are taken; nothing empty is offered", () => {
    for (const [black, orange] of [[{ score: { home: 0, away: 0 }, round: "1. kārta" }, {}], [{}, { score: { home: 0, away: 0 }, round: "1. kārta" }]]) {
      const [decision] = planRun(reads(black, orange), snapshot(), AFTER_WINDOW).games;
      assert.deepEqual(decision.proposals, []);
      assert.deepEqual([created(decision).homeScore, created(decision).awayScore, created(decision).round], [0, 0, "1. kārta"]);
    }
  });

  test("two different scores: a choice between the two, the game without a score", () => {
    const [decision] = planRun(reads({ score: { home: 0, away: 0 } }, { score: { home: 1, away: 0 } }), snapshot(), AFTER_WINDOW).games;
    assert.deepEqual(decision.proposals.map((draft) => [draft.kind, (draft.after as { value: unknown }).value]),
      [["sources_disagree", { home: 0, away: 0 }], ["sources_disagree", { home: 1, away: 0 }]]);
    assert.equal(created(decision).homeScore, null);
  });
});

describe("planGroup: a re-read ordered to ask the questions of an older card", () => {
  const goal = { kind: "goal" as const, side: "home" as const, minute: 10, addedMinutes: null, second: null, sequence: 0, player: { name: "Kārlis Cits", personId: null }, secondPlayer: null };
  const stored = { ...emptyRows(), events: [{ kind: "goal" as const, side: "home" as const, playerId: null, playerName: "Ivars Nezināms", secondPlayerId: null, secondPlayerName: null, minute: 10, addedMinutes: null, second: null, sequence: 0 }] };
  const data = snapshot({
    games: [knownGame({ id: 42, row: { homeScore: 1, awayScore: 0 }, protocol: stored, protocolVersion: 900 })],
    proposals: [proposal({ id: 77, gameId: 42, kind: "reread", subjectKey: "game:42|reread", after: { requestedAt: AFTER_WINDOW, confirm: true } })],
  });

  test("a complete protocol is only proposed, in the window too: nothing is replaced without the admin", () => {
    for (const now of [IN_WINDOW, AFTER_WINDOW]) {
      const decision = decisionOf([readOk(BLACK.sourceId, [observed({ score: { home: 1, away: 0 }, protocol: { kind: "read", protocol: protocol({ events: [goal] }) } })])], data, now, 42);
      assert.equal(decision.writes.some((write) => write.kind === "replaceProtocol"), false);
      assert.deepEqual(decision.proposals.map((draft) => draft.kind), ["protocol_changed"]);
      assert.deepEqual(decision.applied?.map((ref) => ref.kind), ["reread"]);
    }
  });

  test("an empty stored protocol is only proposed too; the ordinary first read still writes it", () => {
    const read = [readOk(BLACK.sourceId, [observed({ score: { home: 1, away: 0 }, protocol: { kind: "read", protocol: protocol({ events: [goal] }) } })])];
    const games = [knownGame({ id: 42, row: { homeScore: 1, awayScore: 0 }, protocolVersion: 900 })];
    const asked = decisionOf(read, snapshot({ games, proposals: data.proposals }), AFTER_WINDOW, 42);
    assert.equal(asked.writes.some((write) => write.kind === "replaceProtocol"), false);
    assert.deepEqual(asked.proposals.map((draft) => draft.kind), ["protocol_changed"]);
    const first = decisionOf(read, snapshot({ games }), AFTER_WINDOW, 42);
    assert.equal(first.writes.some((write) => write.kind === "replaceProtocol"), true);
  });
});

describe("planGroup on a shared game: connections give different protocols", () => {
  const goal = (name: string) => ({ kind: "goal" as const, side: "home" as const, minute: 10, addedMinutes: null, second: null, sequence: 0, player: { name, personId: null }, secondPlayer: null });
  const waiting = { rowKind: "lineup", row: { side: "home", number: 9, isStarter: true, isCaptain: false, isGoalkeeper: false, name: "Toms Nezināmais", personId: null } };

  test("«was» of the choice holds the rows waiting for their person", () => {
    const data = snapshot({
      games: [sharedGame({ row: { homeEntryId: BLACK.entryId, awayEntryId: ORANGE.entryId, awayOpponentId: null, homeScore: 1, awayScore: 0 }, protocolVersion: 900 })],
      proposals: [proposal({ id: 6, gameId: 40, kind: "unknown_person", subjectKey: "who:game:40|lineup|main|home|x|0", after: { deferred: waiting } })],
    });
    const read = (sourceId: number, name: string) => readOk(sourceId, [sharedObservation(sourceId, { score: { home: 1, away: 0 }, protocol: { kind: "read", protocol: protocol({ events: [goal(name)] }) } })]);
    const decision = decisionOf([read(BLACK.sourceId, "Kārlis Cits"), read(ORANGE.sourceId, "Jānis Trešais")], data, AFTER_WINDOW, 40);
    const choices = decision.proposals.filter((draft) => draft.kind === "sources_disagree");
    assert.equal(choices.length, 2);
    assert.deepEqual((choices[0].before as { deferred: unknown[] }).deferred, [waiting]);
  });
});

describe("a «read again» ordered by the admin, a coach's card asked about before", () => {
  const LATE = AFTER_WINDOW + 20 * 24 * 3600 * 1000;
  const card = { kind: "yellow" as const, side: "home" as const, minute: 80, addedMinutes: null, second: null, sequence: 3 };
  const source = observed({ score: { home: 0, away: 0 }, protocol: { kind: "read", protocol: protocol({
    coaches: [{ side: "home", sequence: 0, name: "Ivars Treneris", roleText: "Galvenais treneris" }],
    lineups: [{ side: "home", sequence: 0, person: { name: "Jānis Ozoliņš", personId: "511" }, isStarter: true, isCaptain: false, isGoalkeeper: false, number: 3 }],
    events: [{ ...card, player: { name: "Ivars Treneris", personId: null }, secondPlayer: null }],
  }) } });
  const old = proposal({ id: 78, sourceId: BLACK.sourceId, gameId: 42, kind: "unknown_person", subjectKey: "who:game:42|event|player|home|x|0" });
  const order = proposal({ id: 77, sourceId: BLACK.sourceId, gameId: 42, kind: "reread", subjectKey: "game:42|reread", after: { requestedAt: LATE - 1000, confirm: true } });

  test("the stored protocol is already the rebuilt one: the old question is closed and the order applied", () => {
    const first = decisionOf([readOk(BLACK.sourceId, [source])], snapshot({ games: [knownGame({ id: 42, row: { homeScore: 0, awayScore: 0 } })] }), LATE, 42);
    const written = first.writes.find((write) => write.kind === "replaceProtocol");
    assert.ok(written?.kind === "replaceProtocol");
    const data = snapshot({ games: [knownGame({ id: 42, row: { homeScore: 0, awayScore: 0 }, protocol: written.protocol, protocolVersion: 900 })], proposals: [old, order] });
    const plan = planRun([readOk(BLACK.sourceId, [source])], data, LATE);
    const [decision] = plan.games;
    assert.deepEqual(decision.applied, [{ sourceId: BLACK.sourceId, subjectKey: "game:42|reread", kind: "reread" }]);
    // The card is not asked about again, and the sweep reaches the protocol, so the old question is closed there.
    assert.ok(!decision.proposals.some((draft) => draft.subjectKey.startsWith("who:game:42|event|")));
    assert.deepEqual(plan.sweep, [{ sourceId: BLACK.sourceId, scopes: [{ kind: "list" }, { kind: "protocol", gameId: 42 }] }]);
  });
});
