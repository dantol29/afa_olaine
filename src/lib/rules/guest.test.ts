import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { entryGuestIds, unlinkedEntryTeams } from "@/lib/rules/guest";

const FOOTBALL = 1;
const FUTSAL = 2;
const SEASON = 100;
const OTHER_SEASON = 101;

const rosters = [
  { playerId: 1, teamId: 10, seasonId: SEASON },
  { playerId: 2, teamId: 11, seasonId: SEASON },
  { playerId: 3, teamId: 10, seasonId: OTHER_SEASON },
];

describe("guest in a tournament", () => {
  test("in the entry's roster but in none of its linked teams that season: a guest", () => {
    const guests = entryGuestIds({
      rosterPlayerIds: [1, 2, 3, 4],
      linkedTeams: [{ id: 10, sportId: FOOTBALL }],
      seasonId: SEASON,
      sportId: FOOTBALL,
      teamRosters: rosters,
    });
    // 1 is in team 10 that season; 2 is in another club team; 3 was in team 10 another season; 4 is in no team.
    assert.deepEqual([...guests].sort(), [2, 3, 4]);
  });

  // Rosters know the season only, so joining late or leaving ("has left") inside the season changes nothing.
  test("any roster row in a linked team that season makes the player ours", () => {
    const guests = entryGuestIds({
      rosterPlayerIds: [1],
      linkedTeams: [{ id: 10, sportId: FOOTBALL }],
      seasonId: SEASON,
      sportId: FOOTBALL,
      teamRosters: [{ playerId: 1, teamId: 10, seasonId: SEASON }],
    });
    assert.equal(guests.size, 0);
  });

  test("an entry without linked teams marks nobody", () => {
    assert.equal(entryGuestIds({ rosterPlayerIds: [4], linkedTeams: [], seasonId: SEASON, sportId: FOOTBALL, teamRosters: rosters }).size, 0);
  });

  test("an entry linked to a team of another sport marks nobody", () => {
    const linkedTeams = [{ id: 10, sportId: FOOTBALL }, { id: 12, sportId: FUTSAL }];
    assert.equal(entryGuestIds({ rosterPlayerIds: [4], linkedTeams, seasonId: SEASON, sportId: FOOTBALL, teamRosters: rosters }).size, 0);
  });
});

describe("teams of an entry's players that are not ticked", () => {
  // Football 1 (main team 1, current season 10), futsal 2 (current season 20).
  const sports = [{ id: 1, currentSeasonId: 10, mainTeamId: 1 }, { id: 2, currentSeasonId: 20, mainTeamId: null }];
  const teams = [1, 2, 3, 4].map((id) => ({ id, sportId: 1, isActive: id !== 4 }));
  const row = (playerId: number, teamId: number, values: { seasonId?: number; hasLeft?: boolean } = {}) => ({ playerId, teamId, seasonId: 10, hasLeft: false, ...values });
  const find = (linkedTeamIds: number[], rosters: ReturnType<typeof row>[], players = [100, 101, 102]) =>
    unlinkedEntryTeams({ rosterPlayerIds: players, linkedTeamIds, seasonId: 20, sportId: 2, sports, teams, teamRosters: rosters });

  test("football teams in a futsal entry are read in football's current season", () => {
    const rosters = [row(100, 2), row(101, 3), row(102, 3, { seasonId: 9 })];
    assert.deepEqual(find([2], rosters), [{ teamId: 3, playerIds: [101] }]);
  });

  test("a player of a ticked team, a left row and an inactive team give nothing", () => {
    assert.deepEqual(find([2], [row(100, 2), row(100, 3), row(101, 3, { hasLeft: true }), row(102, 4)]), []);
  });

  test("an entry of a main team is left alone", () => {
    assert.deepEqual(find([1], [row(100, 3)]), []);
  });
});
