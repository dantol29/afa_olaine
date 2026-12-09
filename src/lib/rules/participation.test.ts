import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { playerParticipation, type ParticipationEvent } from "@/lib/rules/participation";

const regulation = { periods: 2, periodMinutes: 45 };
const sub = (on: number, off: number, minute: number | null, sequence = 0): ParticipationEvent =>
  ({ kind: "substitution", playerId: on, secondPlayerId: off, minute, sequence });
const card = (kind: "red" | "second_yellow" | "yellow", playerId: number, minute: number | null): ParticipationEvent =>
  ({ kind, playerId, secondPlayerId: null, minute, sequence: 0 });

const lineup = [
  { playerId: 1, isStarter: true },
  { playerId: 2, isStarter: false },
  { playerId: 3, isStarter: false },
  { playerId: 4, isStarter: true },
];
const run = (playerId: number, events: ParticipationEvent[], fields: { regulation?: typeof regulation | null; extraTime?: boolean } = {}) =>
  playerParticipation({ playerId, lineup, events, regulation: fields.regulation === undefined ? regulation : fields.regulation, extraTime: fields.extraTime ?? false });

describe("participation and minutes", () => {
  test("not in the lineup: not in the protocol, nothing else known", () => {
    assert.deepEqual(run(99, []), { inProtocol: false, tookField: null, minutes: null });
  });

  test("starters and substitutes not split: only 'in the protocol'", () => {
    const result = playerParticipation({ playerId: 5, lineup: [{ playerId: 5, isStarter: null }], events: [], regulation, extraTime: false });
    assert.deepEqual(result, { inProtocol: true, tookField: null, minutes: null });
  });

  test("a starter substituted at 60 played 60; the substitute who came on played 30", () => {
    const events = [sub(2, 1, 60)];
    assert.deepEqual(run(1, events), { inProtocol: true, tookField: true, minutes: 60 });
    assert.deepEqual(run(2, events), { inProtocol: true, tookField: true, minutes: 30 });
  });

  test("an unused substitute took no field and played 0", () => {
    assert.deepEqual(run(3, [sub(2, 1, 60)]), { inProtocol: true, tookField: false, minutes: 0 });
  });

  test("a starter playing through gets the whole regulation, not the calendar length", () => {
    assert.deepEqual(run(4, []), { inProtocol: true, tookField: true, minutes: 90 });
  });

  test("a red card ends the time on the field; a yellow does not", () => {
    assert.equal(run(4, [card("red", 4, 70)]).minutes, 70);
    assert.equal(run(4, [card("second_yellow", 4, 80)]).minutes, 80);
    assert.equal(run(4, [card("yellow", 4, 20)]).minutes, 90);
  });

  test("a stoppage-time minute is capped at the regulation", () => {
    assert.equal(run(2, [sub(2, 1, 95)]).minutes, 0);
    assert.equal(run(1, [sub(2, 1, 95)]).minutes, 90);
  });

  test("on, off and on again (futsal) adds the pieces", () => {
    const futsal = { periods: 2, periodMinutes: 20 };
    const events = [sub(2, 1, 10, 1), sub(1, 2, 25, 2)];
    assert.equal(run(1, events, { regulation: futsal }).minutes, 10 + 15);
    assert.equal(run(2, events, { regulation: futsal }).minutes, 15);
  });

  test("a substitution without a minute: minutes unknown, still took the field", () => {
    assert.deepEqual(run(2, [sub(2, 1, null)]), { inProtocol: true, tookField: true, minutes: null });
  });

  test("unknown regulation or extra time: minutes unknown", () => {
    assert.equal(run(4, [], { regulation: null }).minutes, null);
    assert.equal(run(4, [], { extraTime: true }).minutes, null);
  });

  test("contradicting data gives unknown, not a number", () => {
    // A starter coming on again without having gone off.
    assert.equal(run(1, [sub(1, 3, 30)]).minutes, null);
    // A substitute going off without having come on.
    assert.equal(run(3, [sub(2, 3, 30)]).minutes, null);
  });
});
