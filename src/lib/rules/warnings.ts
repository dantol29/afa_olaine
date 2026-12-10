// Warnings and hints of the admin home. Nothing is stored: each check takes rows already loaded and returns what to
// show; an empty result hides its block.
// Warnings: goals in the feed differ from the score; a player of an event is missing from the game's lineup; a
// player's event side differs from the lineup side; venue clashes; a team linked to an entry of another sport.
// Hints: players without a team; namesakes; "also a player" with another name or birthdate; a championship still
// marked current with games and none left to come. Plus the list of played games without a score.
import type { championships, entries, entryTeams, events, gameEvents, gameLineups, games, players, seasons, staff, teamRosters, teams } from "@/db/schema";
import { nameKey } from "@/lib/player-import";
import { PLAYER_GOAL_KINDS } from "@/lib/rules/player-stats";
import { gameEnd, hasGameStarted, isGamePlayed, isGameScheduled, type TimedGame, type WallClock } from "@/lib/rules/time";
import { GAME_BUFFER_MINUTES, wallClockMinutes } from "@/lib/venue-clash";

type Game = typeof games.$inferSelect;
type GameEvent = typeof gameEvents.$inferSelect;
type GameLineup = typeof gameLineups.$inferSelect;
type Championship = typeof championships.$inferSelect;
type Entry = typeof entries.$inferSelect;
type EntryTeam = typeof entryTeams.$inferSelect;
type Season = typeof seasons.$inferSelect;
type Team = typeof teams.$inferSelect;
type Player = typeof players.$inferSelect;
type Staff = typeof staff.$inferSelect;
type TeamRoster = typeof teamRosters.$inferSelect;
type ClubEvent = typeof events.$inferSelect;
type Side = GameEvent["side"];

/** Kinds that put a goal on the board of their side (own goals count for the side they are recorded on). */
const SCORE_KINDS: ReadonlySet<GameEvent["kind"]> = new Set([...PLAYER_GOAL_KINDS, "own_goal"]);

// ---------------------------------------------------------------------------
// Warnings
// ---------------------------------------------------------------------------

export type GoalCountMismatch = { gameId: number; feed: Record<Side, number>; score: Record<Side, number> };

/** Games whose goals in the feed differ from the score, technical games and games without a score aside. The penalty
 *  shootout is not in the feed and not in the score. */
export function goalCountMismatches(
  allGames: readonly Pick<Game, "id" | "status" | "homeScore" | "awayScore">[],
  allEvents: readonly Pick<GameEvent, "gameId" | "kind" | "side">[],
): GoalCountMismatch[] {
  return allGames.flatMap((game) => {
    if (game.status === "technical" || game.homeScore === null || game.awayScore === null) return [];
    const feed = { home: 0, away: 0 };
    for (const event of allEvents) {
      if (event.gameId === game.id && SCORE_KINDS.has(event.kind)) feed[event.side] += 1;
    }
    if (feed.home === game.homeScore && feed.away === game.awayScore) return [];
    return [{ gameId: game.id, feed, score: { home: game.homeScore, away: game.awayScore } }];
  });
}

type LineupRow = Pick<GameLineup, "gameId" | "playerId" | "side">;
type WarningEvent = Pick<GameEvent, "id" | "gameId" | "kind" | "side" | "playerId" | "secondPlayerId">;

function lineupsByGame(lineups: readonly LineupRow[]): Map<number, Map<number, Side>> {
  const byGame = new Map<number, Map<number, Side>>();
  for (const row of lineups) {
    const sides = byGame.get(row.gameId) ?? new Map<number, Side>();
    sides.set(row.playerId, row.side);
    byGame.set(row.gameId, sides);
  }
  return byGame;
}

function eventPlayers(event: WarningEvent): number[] {
  return [event.playerId, event.secondPlayerId].filter((id): id is number => id !== null);
}

/** Our players named in events (author or second player) who are not in the game's lineup. Only games with a lineup
 *  are checked: many games have none. */
export function eventPlayersOutsideLineup(
  allEvents: readonly WarningEvent[],
  lineups: readonly LineupRow[],
): { eventId: number; gameId: number; playerId: number }[] {
  const byGame = lineupsByGame(lineups);
  return allEvents.flatMap((event) => {
    const lineup = byGame.get(event.gameId);
    if (!lineup) return [];
    return eventPlayers(event)
      .filter((playerId) => !lineup.has(playerId))
      .map((playerId) => ({ eventId: event.id, gameId: event.gameId, playerId }));
  });
}

/** Events whose side differs from the side of their player in the game's lineup. An own goal is recorded on the other
 *  side by definition, so it is not checked. Players outside the lineup are the previous warning's. */
export function eventSideMismatches(
  allEvents: readonly WarningEvent[],
  lineups: readonly LineupRow[],
): { eventId: number; gameId: number; playerId: number; eventSide: Side; lineupSide: Side }[] {
  const byGame = lineupsByGame(lineups);
  return allEvents.flatMap((event) => {
    const lineup = byGame.get(event.gameId);
    if (!lineup || event.kind === "own_goal") return [];
    return eventPlayers(event).flatMap((playerId) => {
      const lineupSide = lineup.get(playerId);
      return lineupSide && lineupSide !== event.side
        ? [{ eventId: event.id, gameId: event.gameId, playerId, eventSide: event.side, lineupSide }]
        : [];
    });
  });
}

/** Entry–team links where the team's sport is not the championship's (a warning, not a refusal). */
export function teamSportMismatches(data: {
  entryTeams: readonly EntryTeam[];
  teams: readonly Pick<Team, "id" | "sportId">[];
  entries: readonly Pick<Entry, "id" | "championshipId">[];
  championships: readonly Pick<Championship, "id" | "seasonId">[];
  seasons: readonly Pick<Season, "id" | "sportId">[];
}): EntryTeam[] {
  const teamSport = new Map(data.teams.map((team) => [team.id, team.sportId]));
  const seasonSport = new Map(data.seasons.map((season) => [season.id, season.sportId]));
  const championshipSport = new Map(data.championships.map((championship) => [championship.id, seasonSport.get(championship.seasonId)]));
  const entrySport = new Map(data.entries.map((entry) => [entry.id, championshipSport.get(entry.championshipId)]));
  return data.entryTeams.filter((link) => {
    const team = teamSport.get(link.teamId);
    const entry = entrySport.get(link.entryId);
    return team !== undefined && entry !== undefined && team !== entry;
  });
}

export type VenueBooking = { kind: "game" | "event"; id: number; venueId: number; start: WallClock; end: WallClock };

/** A game as a venue booking, ending by the end-of-game rule; null for a cancelled or postponed game, which
 *  takes no venue time. */
export function gameBooking(
  game: Pick<Game, "id" | "venueId" | "status"> & TimedGame,
  championship: Pick<Championship, "periods" | "periodMinutes"> | null,
): VenueBooking | null {
  if (!isGameScheduled(game)) return null;
  return { kind: "game", id: game.id, venueId: game.venueId, start: { date: game.date, time: game.startTime }, end: gameEnd(game, championship) };
}

export function eventBooking(event: Pick<ClubEvent, "id" | "venueId" | "date" | "startTime" | "endDate" | "endTime">): VenueBooking {
  return {
    kind: "event",
    id: event.id,
    venueId: event.venueId,
    start: { date: event.date, time: event.startTime },
    end: { date: event.endDate ?? event.date, time: event.endTime },
  };
}

function span(booking: VenueBooking): { start: number; end: number } | null {
  const start = wallClockMinutes(booking.start.date, booking.start.time);
  const end = wallClockMinutes(booking.end.date, booking.end.time);
  return Number.isFinite(start) && Number.isFinite(end) && end > start ? { start, end } : null;
}

/** Two bookings of one venue (the same venue record, whatever its spellings in the sources) that get in each other's
 *  way: a game and anything else overlapping or less than the game buffer apart. Two events sharing a venue are not a
 *  warning, as before. Each pair once, earlier first, by start. */
export function venueClashes(bookings: readonly VenueBooking[]): { first: VenueBooking; second: VenueBooking }[] {
  const pairs: { first: VenueBooking; second: VenueBooking; start: number }[] = [];
  for (let i = 0; i < bookings.length; i++) {
    for (let j = i + 1; j < bookings.length; j++) {
      const [a, b] = [bookings[i], bookings[j]];
      if (a.venueId !== b.venueId || (a.kind !== "game" && b.kind !== "game")) continue;
      const [spanA, spanB] = [span(a), span(b)];
      if (!spanA || !spanB) continue;
      if (!(spanA.start < spanB.end + GAME_BUFFER_MINUTES && spanB.start < spanA.end + GAME_BUFFER_MINUTES)) continue;
      pairs.push(spanA.start <= spanB.start ? { first: a, second: b, start: spanA.start } : { first: b, second: a, start: spanB.start });
    }
  }
  return pairs.sort((x, y) => x.start - y.start).map(({ first, second }) => ({ first, second }));
}

/** Played games (their start in Riga has come) without a score, latest first. A game later today is not listed yet. */
export function gamesWithoutScore<G extends Pick<Game, "date" | "startTime" | "status" | "homeScore">>(
  allGames: readonly G[],
  now: Date | number,
): G[] {
  return allGames
    .filter((game) => game.homeScore === null && isGamePlayed(game, now))
    .sort((a, b) => b.date.localeCompare(a.date) || b.startTime.localeCompare(a.startTime));
}

// ---------------------------------------------------------------------------
// Hints
// ---------------------------------------------------------------------------

/**
 * The one meaning of "player without a team" (the Sākums hint and the Spēlētāji filter "Bez komandas"): an active
 * player with no roster row, not marked "aizgājis", in the current season of any sport. A former or external player
 * has no team on purpose, so is never listed. While no sport has a current season (a club being set up) every season
 * counts, as the hint always did.
 */
export function playersWithoutTeam<P extends Pick<Player, "id" | "status">>(
  allPlayers: readonly P[],
  rosters: readonly Pick<TeamRoster, "playerId" | "seasonId" | "hasLeft">[],
  currentSeasonIds: ReadonlySet<number>,
): P[] {
  const inTeam = new Set(
    rosters
      .filter((roster) => !roster.hasLeft && (currentSeasonIds.size === 0 || currentSeasonIds.has(roster.seasonId)))
      .map((roster) => roster.playerId),
  );
  return allPlayers.filter((player) => player.status === "active" && !inTeam.has(player.id));
}

/** Players sharing a name (whatever the word order, case or Latvian letters), in groups of two or more. Birthdates
 *  are not compared: namesakes with different dates are the case the admin must tell apart. */
export function namesakes<P extends Pick<Player, "name">>(allPlayers: readonly P[]): P[][] {
  const groups = new Map<string, P[]>();
  for (const player of allPlayers) {
    const key = nameKey(player.name);
    groups.set(key, [...(groups.get(key) ?? []), player]);
  }
  return [...groups.values()].filter((group) => group.length > 1);
}

/** Staff records linked to a player ("also a player") whose name or birthdate differs from the player's. An empty
 *  staff birthdate is not a difference: it is optional for staff. Nothing is corrected automatically. */
export function staffPlayerMismatches<S extends Pick<Staff, "playerId" | "name" | "birthdate">>(
  allStaff: readonly S[],
  allPlayers: readonly Pick<Player, "id" | "name" | "birthdate">[],
): { staff: S; nameDiffers: boolean; birthdateDiffers: boolean }[] {
  const playersById = new Map(allPlayers.map((player) => [player.id, player]));
  return allStaff.flatMap((person) => {
    const player = person.playerId === null ? undefined : playersById.get(person.playerId);
    if (!player) return [];
    const nameDiffers = nameKey(person.name) !== nameKey(player.name);
    const birthdateDiffers = person.birthdate !== null && person.birthdate !== player.birthdate;
    return nameDiffers || birthdateDiffers ? [{ staff: person, nameDiffers, birthdateDiffers }] : [];
  });
}

/** Championships still marked current that have games and none still to come ("forgot to untick current"). Cancelled
 *  games are not counted at all; a postponed game is still to come. */
export function finishedCurrentChampionships<C extends Pick<Championship, "id" | "isCurrent">>(data: {
  championships: readonly C[];
  entries: readonly Pick<Entry, "id" | "championshipId">[];
  games: readonly Pick<Game, "homeEntryId" | "awayEntryId" | "date" | "startTime" | "status">[];
  now: Date | number;
}): C[] {
  const championshipOfEntry = new Map(data.entries.map((entry) => [entry.id, entry.championshipId]));
  const withGames = new Set<number>();
  const withComing = new Set<number>();
  for (const game of data.games) {
    if (game.status === "cancelled") continue;
    const entryId = game.homeEntryId ?? game.awayEntryId;
    const championshipId = entryId === null ? undefined : championshipOfEntry.get(entryId);
    if (championshipId === undefined) continue;
    withGames.add(championshipId);
    if (game.status === "postponed" || !hasGameStarted(game, data.now)) withComing.add(championshipId);
  }
  return data.championships.filter(
    (championship) => championship.isCurrent && withGames.has(championship.id) && !withComing.has(championship.id),
  );
}
