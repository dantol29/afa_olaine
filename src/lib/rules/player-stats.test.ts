import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { goalsByPlayer, playerGoals, type StatisticsEvent, type StatisticsGame } from "@/lib/rules/player-stats";

const game = (id: number, fields: Partial<StatisticsGame> = {}): StatisticsGame => ({ id, status: "normal", isFriendly: false, ...fields });
const event = (gameId: number, kind: StatisticsEvent["kind"], playerId: number | null): StatisticsEvent => ({ gameId, kind, playerId });

describe("player goals", () => {
  test("goals, penalty goals and 10 m penalty goals count; own goals and missed penalties do not", () => {
    const events = [
      event(1, "goal", 7), event(1, "penalty_goal", 7), event(1, "penalty_goal_10m", 7),
      event(1, "own_goal", 7), event(1, "missed_penalty", 7), event(1, "yellow", 7),
    ];
    assert.equal(playerGoals(7, events, [game(1)]), 3);
  });

  test("two lines without a minute are two goals", () => {
    assert.equal(playerGoals(7, [event(1, "goal", 7), event(1, "goal", 7)], [game(1)]), 2);
  });

  test("normal and technical games count; cancelled, postponed and friendlies do not", () => {
    const allGames = [
      game(1), game(2, { status: "technical" }), game(3, { status: "cancelled" }),
      game(4, { status: "postponed" }), game(5, { isFriendly: true }),
    ];
    const events = [1, 2, 3, 4, 5].map((id) => event(id, "goal", 7));
    assert.equal(playerGoals(7, events, allGames), 2);
  });

  test("a goal written as text (not yet linked to a player) counts for nobody", () => {
    assert.deepEqual([...goalsByPlayer([event(1, "goal", null), event(1, "goal", 8)], [game(1)])], [[8, 1]]);
  });

  test("a player without goals has zero", () => {
    assert.equal(playerGoals(9, [event(1, "goal", 7)], [game(1)]), 0);
  });
});
