import "server-only";

import { and, desc, eq, inArray, like, or } from "drizzle-orm";

import { db } from "@/db/client";
import { articles, photos, players, sports, staff, staffPositions, staffRoles, teamRosters, teams } from "@/db/schema";
import { articlePath } from "@/lib/article-path";
import { FOOTBALL_SPORT_KEY, teamPagePath } from "@/lib/club-paths";
import { sortByName, uniqueSortedLabels } from "@/lib/ordering";
import { loadProfilePhotoIds } from "@/lib/public-profile-data";
import { loadPhotoUrls } from "@/lib/public-team-data";
import { currentSeasonIds } from "@/lib/rules/season";
import { mainRole } from "@/lib/rules/staff-role";

// Who is found (plan §6, hidden and former): exactly the people whose profile opens — visible ones, a former player
// included (marked as such); hidden people never. Only active teams are found, as only they are on the site.

const RESULT_LIMIT = 5;

export type SearchResults = {
  articles: { slug: string; path: string; title: string; excerpt: string; image: string }[];
  /** `teams` are the player's teams in the current season, as on the team pages; empty for a former player. */
  players: { id: number; name: string; photoUrl: string | null; teams: string | null; isFormer: boolean }[];
  /** `role` is the person's main role, as under the name in the profile; null without positions. */
  staff: { id: number; name: string; role: string | null; photoUrl: string | null }[];
  /** `path` is the team's one address; `sport` is the detail line (plan §6, visible change Г). */
  teams: { id: number; name: string; sport: string; path: string }[];
};

/** SQL cannot order Latvian names, so every name match is loaded and the first results are taken after sorting. */
function firstByName<T>(rows: T[], getName: (row: T) => string): T[] {
  return sortByName(rows, getName).slice(0, RESULT_LIMIT);
}

const EMPTY_RESULTS: SearchResults = { articles: [], players: [], staff: [], teams: [] };

async function searchArticles(pattern: string): Promise<SearchResults["articles"]> {
  const rows = await db
    .select({ id: articles.id, slug: articles.slug, title: articles.title, excerpt: articles.excerpt, image: photos.url })
    .from(articles)
    .innerJoin(photos, eq(photos.id, articles.photoId))
    .where(or(like(articles.title, pattern), like(articles.excerpt, pattern)))
    .orderBy(desc(articles.date), desc(articles.createdAt), desc(articles.id))
    .limit(RESULT_LIMIT);
  return rows.map((row) => ({ slug: row.slug, path: articlePath(row), title: row.title, excerpt: row.excerpt, image: row.image }));
}

/** Team names of each player's current rosters (not left, active team), as the team pages list them. Football and
 *  futsal may both have a "U15": a name the player has in two sports gets its sport added. */
async function loadCurrentTeamLabels(playerIds: number[]): Promise<Map<number, string[]>> {
  const seasonIds = [...currentSeasonIds(await db.select({ currentSeasonId: sports.currentSeasonId }).from(sports))];
  if (playerIds.length === 0 || seasonIds.length === 0) return new Map();
  const rows = await db
    .select({ playerId: teamRosters.playerId, teamId: teams.id, teamName: teams.name, sportName: sports.name })
    .from(teamRosters)
    .innerJoin(teams, eq(teams.id, teamRosters.teamId))
    .innerJoin(sports, eq(sports.id, teams.sportId))
    .where(and(
      inArray(teamRosters.playerId, playerIds),
      inArray(teamRosters.seasonId, seasonIds),
      eq(teamRosters.hasLeft, false),
      eq(teams.isActive, true),
    ));
  const labels = new Map<number, string[]>();
  for (const playerId of playerIds) {
    const own = rows.filter((row) => row.playerId === playerId);
    const shared = (name: string) => new Set(own.filter((row) => row.teamName === name).map((row) => row.teamId)).size > 1;
    labels.set(playerId, uniqueSortedLabels(own.map((row) => (shared(row.teamName) ? `${row.teamName} (${row.sportName})` : row.teamName))));
  }
  return labels;
}

async function searchPlayers(pattern: string): Promise<SearchResults["players"]> {
  const rows = firstByName(
    await db.select({ id: players.id, name: players.name, photoId: players.photoId, status: players.status })
      .from(players)
      .where(and(eq(players.isVisible, true), like(players.name, pattern))),
    (player) => player.name,
  );
  // The photo is the one the profile shows: without a main photo, a roster photo stands in.
  const [teamLabels, photoIds] = await Promise.all([
    loadCurrentTeamLabels(rows.map((row) => row.id)),
    loadProfilePhotoIds(rows),
  ]);
  const urls = await loadPhotoUrls(photoIds.values());
  return rows.map((row) => {
    const isFormer = row.status === "former";
    // A former player is not in the current rosters (team pages), so no team is named for them either.
    const teamNames = isFormer ? [] : teamLabels.get(row.id) ?? [];
    const photoId = photoIds.get(row.id) ?? null;
    return {
      id: row.id,
      name: row.name,
      photoUrl: photoId === null ? null : urls.get(photoId) ?? null,
      teams: teamNames.join(", ") || null,
      isFormer,
    };
  });
}

async function searchStaff(pattern: string): Promise<SearchResults["staff"]> {
  const rows = firstByName(
    await db.select({ id: staff.id, name: staff.name, photoId: staff.photoId })
      .from(staff)
      .where(and(eq(staff.isVisible, true), like(staff.name, pattern))),
    (person) => person.name,
  );
  if (rows.length === 0) return [];
  const [positions, urls] = await Promise.all([
    db.select({ staffId: staffPositions.staffId, teamId: staffPositions.teamId, role: { id: staffRoles.id, name: staffRoles.name, sortOrder: staffRoles.sortOrder } })
      .from(staffPositions)
      .innerJoin(staffRoles, eq(staffRoles.id, staffPositions.roleId))
      .where(inArray(staffPositions.staffId, rows.map((row) => row.id))),
    loadPhotoUrls(rows.map((row) => row.photoId)),
  ]);
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    role: mainRole(positions.filter((position) => position.staffId === row.id))?.name ?? null,
    photoUrl: row.photoId === null ? null : urls.get(row.photoId) ?? null,
  }));
}

async function searchTeams(pattern: string): Promise<SearchResults["teams"]> {
  const rows = await db
    .select({ id: teams.id, name: teams.name, sportKey: sports.key, sportName: sports.name, sportMainTeamId: sports.mainTeamId })
    .from(teams)
    .innerJoin(sports, eq(sports.id, teams.sportId))
    .where(and(eq(teams.isActive, true), like(teams.name, pattern)));
  return firstByName(rows, (team) => team.name).map((team) => ({
    id: team.id,
    name: team.name,
    sport: team.sportName,
    path: teamPagePath({
      id: team.id,
      sportKey: team.sportKey,
      isMainFootballTeam: team.sportKey === FOOTBALL_SPORT_KEY && team.sportMainTeamId === team.id,
    }),
  }));
}

/** Simple case-insensitive substring search across the site's public content — players, staff, teams, and news
 *  articles. Good enough for a club site's content volume; no need for a real search index. */
export async function searchSite(query: string): Promise<SearchResults> {
  const q = query.trim();
  if (q.length < 2) return EMPTY_RESULTS;

  const pattern = `%${q}%`;
  const [articleResults, playerResults, staffResults, teamResults] = await Promise.all([
    searchArticles(pattern),
    searchPlayers(pattern),
    searchStaff(pattern),
    searchTeams(pattern),
  ]);
  return { articles: articleResults, players: playerResults, staff: staffResults, teams: teamResults };
}
