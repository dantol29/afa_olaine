import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { defaultEventSide, eventPeople, keepsStoredPlayer } from "./protocol-form";

describe("what the protocol screen offers", () => {
  const homeOurs = { home: true, away: false };
  const awayOurs = { home: false, away: true };

  test("a new event starts on our side", () => {
    assert.equal(defaultEventSide(true, false), "home");
    assert.equal(defaultEventSide(false, true), "away");
    assert.equal(defaultEventSide(true, true), "home");
  });

  test("our list only for our side; an opponent is typed", () => {
    assert.deepEqual(eventPeople("goal", "home", homeOurs), { playerFromList: true, hasSecond: true, secondFromList: true });
    assert.deepEqual(eventPeople("goal", "away", homeOurs), { playerFromList: false, hasSecond: true, secondFromList: false });
  });

  test("a stored player stays while the line speaks of someone of the same side", () => {
    const goal = { kind: "goal", side: "away" as const };
    assert.ok(keepsStoredPlayer("player", goal, goal));
    assert.ok(keepsStoredPlayer("player", goal, { kind: "yellow", side: "away" }));
    assert.ok(keepsStoredPlayer("player", goal, { kind: "own_goal", side: "home" }), "the same side's person, now as an own goal");
    assert.ok(!keepsStoredPlayer("player", goal, { kind: "goal", side: "home" }));
    assert.ok(!keepsStoredPlayer("player", goal, { kind: "own_goal", side: "away" }));
    assert.ok(keepsStoredPlayer("second", goal, goal));
    assert.ok(!keepsStoredPlayer("second", goal, { kind: "own_goal", side: "away" }), "an own goal has no second person");
    assert.ok(!keepsStoredPlayer("second", goal, { kind: "goal", side: "home" }));
  });

  test("an own goal is scored by the other side and has no second person", () => {
    assert.deepEqual(eventPeople("own_goal", "home", awayOurs), { playerFromList: true, hasSecond: false, secondFromList: false });
    assert.deepEqual(eventPeople("own_goal", "away", awayOurs), { playerFromList: false, hasSecond: false, secondFromList: false });
  });
});
