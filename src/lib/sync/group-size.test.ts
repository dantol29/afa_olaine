import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { BLACK, observed, OPPONENT, player, readOk, snapshot } from "../../../test/sync-builders";
import { groupObservations } from "./group";
import { buildRunContext } from "./plan";
import { buildProtocol, NO_ANSWERS } from "./solve/protocol";
import type { SideMatch } from "./types";

// A source that repeats one row or one event thousands of times must not hold the server: the run works in the site's
// own process.

const LIMIT_MS = 1000;
const ROWS = 5000;
const EVENTS = 2000;

describe("very many identical rows", () => {
  test(`${ROWS} rows without a number: one «same time» question with every row, in under a second`, () => {
    const reads = [readOk(BLACK.sourceId, Array.from({ length: ROWS }, () => observed({ externalId: null })))];
    const data = snapshot();
    const context = buildRunContext(reads, data);
    const started = performance.now();
    const result = groupObservations(reads, data, context);
    const took = performance.now() - started;
    assert.deepEqual(result.map((group) => [group.question, group.observations.length]), [["sameTime", ROWS]]);
    assert.ok(took < LIMIT_MS, `${Math.round(took)} ms`);
  });

  const sides: [SideMatch, SideMatch] = [{ kind: "entry", entryId: BLACK.entryId }, { kind: "opponent", opponentId: OPPONENT.id }];
  const players = [player(11, "Kārlis Paraugs", "2011-02-02", { externalIds: [{ sourceType: "lff", value: "511" }] })];
  const goals = (name: string, personId: string | null) => Array.from({ length: EVENTS }, (_, sequence) => ({
    kind: "goal" as const, side: "home" as const, minute: null, addedMinutes: null, second: null, sequence, player: { name, personId }, secondPlayer: null,
  }));
  const ctx = {
    sourceType: "lff" as const, snapshot: { players, staff: [], entryRosters: new Map() },
    context: { rosterRows: new Map(), rosterListed: new Map() }, answers: NO_ANSWERS,
  };
  const build = (name: string, personId: string | null) => {
    const observedProtocol = { events: goals(name, personId), lineups: null, coaches: [], referees: [], attendance: null, extraTime: undefined, decisionText: null };
    const started = performance.now();
    const built = buildProtocol(observedProtocol, sides, ctx);
    return { built, took: performance.now() - started };
  };

  test(`${EVENTS} identical events of an unknown person: a question for each, in under a second`, () => {
    const { built, took } = build("Ivars Nezināms", null);
    assert.equal(built.questions.length, EVENTS);
    assert.deepEqual([built.questions[0].occurrence.n, built.questions[EVENTS - 1].occurrence.n, built.questions[0].occurrence.of], [0, EVENTS - 1, EVENTS]);
    assert.ok(took < LIMIT_MS, `${Math.round(took)} ms`);
  });

  test(`${EVENTS} identical events the source names itself, and some it does not: the questions know who is named`, () => {
    const events = [...goals("Kārlis Paraugs", "511").slice(0, EVENTS - 1), { ...goals("Kārlis Paraugs", null)[0], sequence: EVENTS }];
    const started = performance.now();
    const built = buildProtocol({ events, lineups: null, coaches: [], referees: [], attendance: null, extraTime: undefined, decisionText: null }, sides, ctx);
    const took = performance.now() - started;
    assert.equal(built.rows.events.filter((row) => row.playerId === 11).length, EVENTS - 1);
    assert.equal(built.questions.length, 1);
    assert.equal(Object.keys(built.questions[0].occurrence.named ?? {}).length, EVENTS - 1);
    assert.ok(took < LIMIT_MS, `${Math.round(took)} ms`);
  });
});
