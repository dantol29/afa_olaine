import "server-only";

import { count, countDistinct, eq, or } from "drizzle-orm";
import { union } from "drizzle-orm/sqlite-core";

import { db } from "@/db/client";
import {
  entryRosters, gameEvents, gameLineups, playerAliases, seasons, sources, sports, staffPositions, teamRosters,
} from "@/db/schema";
import { pickRosterSeason, rosterSeasonChoices } from "@/lib/admin-roster-seasons";

// The numbers on a card's tabs: how many rows each tab lists, also for the tabs that are not open. Counting only.

export async function countEntryTabs(entryId: number) {
  const [roster, connections] = await Promise.all([
    db.$count(entryRosters, eq(entryRosters.entryId, entryId)),
    db.$count(sources, eq(sources.entryId, entryId)),
  ]);
  return { roster, sources: connections };
}

/** Rows of the team's roster by season (those who left included, as the tab lists them), and its positions. */
export async function countTeamTabs(teamId: number, sportId: number, requestedSeasonId: number | null) {
  const [[sport], sportSeasons, rosterRows, positions] = await Promise.all([
    db.select({ currentSeasonId: sports.currentSeasonId }).from(sports).where(eq(sports.id, sportId)),
    db.select({ id: seasons.id, name: seasons.name, sortOrder: seasons.sortOrder }).from(seasons).where(eq(seasons.sportId, sportId)),
    db.select({ seasonId: teamRosters.seasonId, value: count() }).from(teamRosters).where(eq(teamRosters.teamId, teamId)).groupBy(teamRosters.seasonId),
    db.$count(staffPositions, eq(staffPositions.teamId, teamId)),
  ]);
  const bySeason = new Map(rosterRows.map((row) => [row.seasonId, row.value]));
  // The season the Sastāvs tab opens on, as the tab itself picks it.
  const season = pickRosterSeason(rosterSeasonChoices(sportSeasons, sport?.currentSeasonId ?? null), requestedSeasonId);
  return { bySeason, roster: season ? bySeason.get(season.id) ?? 0 : 0, positions };
}

export async function countPlayerTabs(playerId: number) {
  // A game lists the player once, whether he is in its lineup, named by its protocol or both.
  const played = union(
    db.select({ gameId: gameLineups.gameId }).from(gameLineups).where(eq(gameLineups.playerId, playerId)),
    db.select({ gameId: gameEvents.gameId }).from(gameEvents).where(or(eq(gameEvents.playerId, playerId), eq(gameEvents.secondPlayerId, playerId))),
  ).as("played");
  const [teams, entries, [games], variants] = await Promise.all([
    db.$count(teamRosters, eq(teamRosters.playerId, playerId)),
    db.$count(entryRosters, eq(entryRosters.playerId, playerId)),
    db.select({ value: countDistinct(played.gameId) }).from(played),
    db.$count(playerAliases, eq(playerAliases.ownerId, playerId)),
  ]);
  return { teams, entries, games: games.value, variants };
}
