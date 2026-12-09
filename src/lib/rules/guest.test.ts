import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { entryGuestIds } from "@/lib/rules/guest";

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
