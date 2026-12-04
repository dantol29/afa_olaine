import "server-only";

import { db } from "@/db/client";
import { orderRoster, sortByName } from "@/lib/ordering";
import { cachePublicData } from "@/lib/public-data-cache";

// Loaders return the final display order, so the cache holds it and components render lists as given.
// SQL has no Latvian collation, so names are ordered in JS after the query.

export const getPublicPlayers = cachePublicData("players", async () =>
  orderRoster(
    await db.query.players.findMany({ with: { playerTeams: { with: { team: true } } } }),
    (player) => player.name,
    (player) => Boolean(player.photoUrl),
  ),
);

export const getPublicCoaches = cachePublicData("coaches", async () =>
  orderRoster(
    await db.query.coaches.findMany({ with: { coachTeams: { with: { team: true } } } }),
    (coach) => coach.name,
    (coach) => Boolean(coach.photoUrl),
  ),
);

/** Academy teams in the admin team order (see compareTeamOrder); the players of each team are in Latvian name order. */
async function loadTeamRosters(futsal: boolean) {
  const academyTeams = await db.query.teams.findMany({
    where: (teams, { and, eq }) => futsal
      ? eq(teams.isFutsal, true)
      : and(eq(teams.isMain, false), eq(teams.isFutsal, false)),
    orderBy: (teams, { asc }) => [asc(teams.sort), asc(teams.id)],
    with: {
      playerTeams: { with: { player: true } },
      coachTeams: { with: { coach: true } },
    },
  });
  return academyTeams.map((team) => ({
    ...team,
    playerTeams: sortByName(team.playerTeams, ({ player }) => player.name),
    coachTeams: orderRoster(team.coachTeams, ({ coach }) => coach.name, ({ coach }) => Boolean(coach.photoUrl)),
  }));
}

export const getPublicAcademyTeams = cachePublicData("academy-football-teams", () => loadTeamRosters(false));
export const getPublicFutsalTeams = cachePublicData("futsal-teams", () => loadTeamRosters(true));

export function toPublicTeamRosters(rows: Awaited<ReturnType<typeof loadTeamRosters>>) {
  return rows.map(({ id, name, groupPhotoUrl, playerTeams, coachTeams }) => ({
    id,
    name,
    groupPhotoUrl,
    players: playerTeams.map(({ player }) => ({ id: player.id, name: player.name, number: player.number, position: player.position })),
    coaches: coachTeams.map(({ coach }) => ({ id: coach.id, name: coach.name, position: coach.position, photoUrl: coach.photoUrl })),
  }));
}
