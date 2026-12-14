import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { playerTeams, type PlayerGoalEvent, type PlayerGoalGame, type PlayerTeamCandidate } from "@/lib/rules/player-teams";

// The "Komanda" tile of a player's profile: the active teams of this season's rosters plus the teams the player scored
// for this season, a goal's team found by the side it was scored on.

const PLAYER = 7;
const FOOTBALL = 1;
const FUTSAL = 2;
const SEASON = 10;
const FUTSAL_SEASON = 20;
const OLD_SEASON = 9;

const team = (id: number, name: string, fields: Partial<PlayerTeamCandidate> = {}): PlayerTeamCandidate =>
  ({ id, name, sort: id, sport: "Futbols", sportId: FOOTBALL, isActive: true, ...fields });
const TEAMS = new Map([
  team(1, "1. līga"),
  team(2, "U-17"),
  team(3, "U-19", { isActive: false }),
  team(4, "U-15"),
  team(5, "U-15", { sport: "Futzāls", sportId: FUTSAL }),
].map((row) => [row.id, row]));

const game = (id: number, fields: Partial<PlayerGoalGame> = {}): PlayerGoalGame =>
  ({ id, status: "normal", isFriendly: false, seasonId: SEASON, sportId: FOOTBALL, homeEntryId: 100, awayEntryId: null, ...fields });
const goal = (gameId: number, side: PlayerGoalEvent["side"] = "home", fields: Partial<PlayerGoalEvent> = {}): PlayerGoalEvent =>
  ({ gameId, kind: "goal", side, playerId: PLAYER, ...fields });

function names(input: Partial<Parameters<typeof playerTeams>[0]>): string[] {
  return playerTeams({
    playerId: PLAYER,
    currentSeasonIds: new Set([SEASON, FUTSAL_SEASON]),
    rosters: [],
    events: [],
    games: [],
    entryTeamIds: new Map([[100, [1]], [200, [2]], [300, []], [400, [2, 4]], [500, [5]], [600, [2, 3]]]),
    teams: TEAMS,
    ...input,
  }).map((row) => (row.sportId === FUTSAL ? `${row.name} futzāls` : row.name));
}

describe("the player's teams", () => {
  test("in a roster of this season without a goal", () => {
    assert.deepEqual(names({ rosters: [{ teamId: 2, seasonId: SEASON, hasLeft: false }] }), ["U-17"]);
  });

  test("a roster of an old season, or one the player has left, does not count", () => {
    assert.deepEqual(names({ rosters: [{ teamId: 2, seasonId: OLD_SEASON, hasLeft: false }, { teamId: 1, seasonId: SEASON, hasLeft: true }] }), []);
  });

  test("a goal without a roster record gives the team of the entry the goal was scored for", () => {
    assert.deepEqual(names({ games: [game(1)], events: [goal(1)] }), ["1. līga"]);
  });

  test("an inactive team is left out, from a roster as from a goal", () => {
    assert.deepEqual(names({ rosters: [{ teamId: 3, seasonId: SEASON, hasLeft: false }] }), []);
    assert.deepEqual(names({ games: [game(1, { homeEntryId: 600 })], events: [goal(1)] }), ["U-17"]);
  });

  test("a goal for the guests in a game of two of our own entries goes to the guests' team, not the first entry's", () => {
    const derby = game(1, { homeEntryId: 100, awayEntryId: 200 });
    assert.deepEqual(names({ games: [derby], events: [goal(1, "away")] }), ["U-17"]);
    assert.deepEqual(names({ games: [derby], events: [goal(1, "home")] }), ["1. līga"]);
  });

  test("a goal on a side that is an opponent, or for an entry without teams, gives no team", () => {
    assert.deepEqual(names({ games: [game(1, { homeEntryId: 100, awayEntryId: null })], events: [goal(1, "away")] }), []);
    assert.deepEqual(names({ games: [game(1, { homeEntryId: 300 })], events: [goal(1)] }), []);
  });

  test("an entry with two teams: the goal cannot be put on one, so both active teams are shown", () => {
    assert.deepEqual(names({ games: [game(1, { homeEntryId: 400 })], events: [goal(1)] }), ["U-17", "U-15"], "in the club's team order");
  });

  test("a game of another sport gives that sport's team, never a team of another sport linked by mistake", () => {
    const futsalGame = game(1, { sportId: FUTSAL, seasonId: FUTSAL_SEASON, homeEntryId: 500 });
    assert.deepEqual(names({ games: [futsalGame], events: [goal(1)] }), ["U-15 futzāls"]);
    assert.deepEqual(names({ games: [{ ...futsalGame, homeEntryId: 100 }], events: [goal(1)] }), []);
  });

  test("only goals the goals tile counts: not a friendly, a cancelled game, an old season, an own goal or another player's", () => {
    assert.deepEqual(names({
      games: [game(1, { isFriendly: true }), game(2, { status: "cancelled" }), game(3, { seasonId: OLD_SEASON }), game(4)],
      events: [goal(1), goal(2), goal(3), goal(4, "home", { kind: "own_goal" }), goal(4, "home", { playerId: 8 })],
    }), []);
    assert.deepEqual(names({ games: [game(1, { status: "technical" })], events: [goal(1, "home", { kind: "penalty_goal" })] }), ["1. līga"]);
  });

  test("each team once, by sport and then in the club's team order", () => {
    assert.deepEqual(names({
      rosters: [{ teamId: 2, seasonId: SEASON, hasLeft: false }, { teamId: 5, seasonId: FUTSAL_SEASON, hasLeft: false }],
      games: [game(1), game(2, { homeEntryId: 200 })],
      events: [goal(1), goal(2), goal(2)],
    }), ["1. līga", "U-17", "U-15 futzāls"]);
  });
});
