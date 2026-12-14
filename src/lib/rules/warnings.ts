// Warnings and hints of the admin home. Nothing is stored: each check takes rows already loaded and returns what to
// show; an empty result hides its block.
// Warnings: goals in the feed differ from the score; a player of an event is missing from the game's lineup; a
// player's event side differs from the lineup side; venue clashes; a team linked to an entry of another sport.
// Hints: players without a team; namesakes; "also a player" with another name or birthdate; a championship still
// marked current with games and none left to come. Plus the list of played games without a score.
// Also: one of our teams or entries with two games at once; a scheduled connection without a successful load for two
// days; a homepage table that cannot be shown. Hints: players older than their team's age; opponents of the coming
// games without a logo.
import { formatIsoBirthdate } from "@/lib/birthdate";
import type {
  championships, entries, entryTeams, events, gameEvents, gameLineups, games, opponents, players, seasons, sources, sports, staff,
  syncRuns, teamRosters, teams,
} from "@/db/schema";
import { nameKey } from "@/lib/player-import";
import { PLAYER_GOAL_KINDS } from "@/lib/rules/player-stats";
import { addWallClockMinutes, gameEnd, hasGameStarted, isGamePlayed, isGameScheduled, type TimedGame, type WallClock } from "@/lib/rules/time";
import { gameGap, wallClockMinutes } from "@/lib/venue-clash";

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

export type VenueBooking = {
  kind: "game" | "event"; id: number; venueId: number; start: WallClock; end: WallClock;
  /** A game's championship; absent or null for an event or when unknown. */
  championshipId?: number | null;
};

/** A game as a venue booking, ending by the end-of-game rule; null for a cancelled or postponed game, which
 *  takes no venue time. */
export function gameBooking(
  game: Pick<Game, "id" | "venueId" | "status"> & TimedGame,
  championship: (Pick<Championship, "periods" | "periodMinutes"> & { id?: number }) | null,
): VenueBooking | null {
  if (!isGameScheduled(game)) return null;
  return {
    kind: "game", id: game.id, venueId: game.venueId, start: { date: game.date, time: game.startTime }, end: gameEnd(game, championship),
    championshipId: championship?.id ?? null,
  };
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
 *  way: a game and anything else overlapping or less than the game buffer apart (see gameGap). Two events sharing a venue are not a
 *  warning, as before. Each pair once, earlier first, by start. */
export function venueClashes(bookings: readonly VenueBooking[]): { first: VenueBooking; second: VenueBooking }[] {
  const pairs: { first: VenueBooking; second: VenueBooking; start: number }[] = [];
  for (let i = 0; i < bookings.length; i++) {
    for (let j = i + 1; j < bookings.length; j++) {
      const [a, b] = [bookings[i], bookings[j]];
      if (a.venueId !== b.venueId || (a.kind !== "game" && b.kind !== "game")) continue;
      const [spanA, spanB] = [span(a), span(b)];
      if (!spanA || !spanB) continue;
      const gap = gameGap(a, b);
      if (!(spanA.start < spanB.end + gap && spanB.start < spanA.end + gap)) continue;
      pairs.push(spanA.start <= spanB.start ? { first: a, second: b, start: spanA.start } : { first: b, second: a, start: spanB.start });
    }
  }
  return pairs.sort((x, y) => x.start - y.start).map(({ first, second }) => ({ first, second }));
}

type ClashGame = Pick<Game, "id" | "venueId" | "status" | "homeEntryId" | "awayEntryId"> & TimedGame;

export type TeamGameClash<G> = {
  first: G;
  second: G;
  /** Our entry that plays in both; null when two championships' entries share a team. */
  entryId: number | null;
  /** The club's teams in question: those of the shared entry, or the ones both entries have. */
  teamIds: number[];
};

const entryIdsOf = (game: Pick<Game, "homeEntryId" | "awayEntryId">) =>
  [game.homeEntryId, game.awayEntryId].filter((id): id is number => id !== null);

/**
 * Two games at the same time that one of our sides cannot both play: one entry in both, or entries of different
 * championships with a team in common (a league and a cup of one age group). Two entries of one championship play at
 * once as a matter of course (two squads made of the same teams), so they are not listed, and a game between two of
 * our entries is one game. Cancelled and postponed games take no time. A pair at one venue is left to the venue
 * clash, which already shows it. Each pair once, earlier first, by start.
 */
export function teamGameClashes<G extends ClashGame>(
  allGames: readonly G[],
  allEntries: readonly Pick<Entry, "id" | "championshipId">[],
  links: readonly EntryTeam[],
  regulations: readonly Pick<Championship, "id" | "periods" | "periodMinutes">[],
): TeamGameClash<G>[] {
  const championshipOfEntry = new Map(allEntries.map((entry) => [entry.id, entry.championshipId]));
  const regulationOf = new Map(regulations.map((championship) => [championship.id, championship]));
  const teamsOf = (entryId: number) => links.filter((link) => link.entryId === entryId).map((link) => link.teamId);
  const timed = allGames.flatMap((game) => {
    const entryId = entryIdsOf(game)[0];
    const booking = gameBooking(game, regulationOf.get(championshipOfEntry.get(entryId ?? -1) ?? -1) ?? null);
    const time = booking ? span(booking) : null;
    return time ? [{ game, ...time }] : [];
  }).sort((a, b) => a.start - b.start || a.game.id - b.game.id);

  const clashes: TeamGameClash<G>[] = [];
  for (let i = 0; i < timed.length; i++) {
    for (let j = i + 1; j < timed.length && timed[j].start < timed[i].end; j++) {
      const [first, second] = [timed[i].game, timed[j].game];
      if (first.venueId === second.venueId) continue;
      const shared = entryIdsOf(first).find((id) => entryIdsOf(second).includes(id));
      if (shared !== undefined) {
        clashes.push({ first, second, entryId: shared, teamIds: teamsOf(shared) });
        continue;
      }
      const common = entryIdsOf(first).flatMap((a) => entryIdsOf(second)
        .filter((b) => championshipOfEntry.get(a) !== championshipOfEntry.get(b))
        .flatMap((b) => teamsOf(a).filter((teamId) => teamsOf(b).includes(teamId))));
      if (common.length > 0) clashes.push({ first, second, entryId: null, teamIds: [...new Set(common)] });
    }
  }
  return clashes;
}

/** A scheduled connection without a successful load for this long is worth a look. Not the 48 hours within which the
 *  load itself may still change a played game's score: that is another rule. */
export const SYNC_STALE_HOURS = 48;
const SYNC_STALE_MS = SYNC_STALE_HOURS * 60 * 60 * 1000;

/** Connections the schedule reads that have had no wholly successful load for too long. A connection younger than the
 *  limit has not had its chance yet. */
export function staleConnections<C extends Pick<typeof sources.$inferSelect, "id" | "isEnabled" | "isScheduled" | "createdAt">>(
  connections: readonly C[],
  runs: readonly Pick<typeof syncRuns.$inferSelect, "sourceId" | "status" | "startedAt">[],
  now: number,
): { connection: C; lastSuccessAt: number | null }[] {
  return connections.flatMap((connection) => {
    if (!connection.isEnabled || !connection.isScheduled || now - connection.createdAt <= SYNC_STALE_MS) return [];
    const successes = runs.filter((run) => run.sourceId === connection.id && run.status === "success").map((run) => run.startedAt);
    const lastSuccessAt = successes.length === 0 ? null : Math.max(...successes);
    return lastSuccessAt !== null && now - lastSuccessAt <= SYNC_STALE_MS ? [] : [{ connection, lastSuccessAt }];
  });
}

/** Why the homepage shows no table although it has a link to one; null when there is nothing to warn about (no link
 *  is not a fault: the link is optional). */
export function standingsAlarm(read: { status: "ok" } | { status: "noOurRow" } | { status: "readFailed"; error: string } | null): string | null {
  if (read === null) return null;
  if (read.status === "readFailed") return `LFF lapu neizdevās nolasīt: ${read.error}`;
  return read.status === "noOurRow" ? "tabulā nav atrasta mūsu komanda" : null;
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

/** "U12", "WU12", "U15 A", "U8 meitenes": the age a youth team's name starts with. */
const AGE_TEAM = /^W?U(\d{1,2})\b/i;
const SEASON_YEAR = /\d{4}/;
/** The coach's rule: a U17 team also takes the players one year older (a championship entry may list a few of them). */
const EXTRA_YEARS_BY_AGE: Record<number, number> = { 17: 1 };

/**
 * The earliest birth year a team of that name allows in that season: U12 in 2026 is 2014 and younger (the club's rule: season year minus age). The year is the
 * season's first one ("2026/27" is 2026), so a winter season does not move its limit at New Year; a season named
 * without a year takes the current one. Null for a team without an age in its name.
 */
export function minBirthYear(teamName: string, seasonName: string, currentYear: number): number | null {
  const age = AGE_TEAM.exec(teamName.trim());
  if (!age) return null;
  return Number(SEASON_YEAR.exec(seasonName)?.[0] ?? currentYear) - Number(age[1]) - (EXTRA_YEARS_BY_AGE[Number(age[1])] ?? 0);
}

/** Players of the current rosters of working teams who are older than the team's age allows. Younger ones may play
 *  up, so they are not listed. */
export function playersTooOld<
  P extends Pick<Player, "id" | "birthdate">,
  T extends Pick<Team, "id" | "name" | "sportId" | "isActive">,
>(data: {
  rosters: readonly Pick<TeamRoster, "playerId" | "teamId" | "seasonId" | "hasLeft">[];
  teams: readonly T[];
  sports: readonly Pick<typeof sports.$inferSelect, "id" | "currentSeasonId">[];
  seasons: readonly Pick<Season, "id" | "name">[];
  players: readonly P[];
  /** "YYYY-MM-DD" in Riga. */
  today: string;
}): { player: P; team: T; minYear: number }[] {
  const playersById = new Map(data.players.map((player) => [player.id, player]));
  const currentYear = Number(data.today.slice(0, 4));
  return data.teams.filter((team) => team.isActive).flatMap((team) => {
    const seasonId = data.sports.find((sport) => sport.id === team.sportId)?.currentSeasonId;
    const season = data.seasons.find((candidate) => candidate.id === seasonId);
    const minYear = season ? minBirthYear(team.name, season.name, currentYear) : null;
    if (minYear === null) return [];
    return data.rosters
      .filter((row) => row.teamId === team.id && row.seasonId === seasonId && !row.hasLeft)
      .flatMap((row) => playersById.get(row.playerId) ?? [])
      .filter((player) => Number(player.birthdate.slice(0, 4)) < minYear)
      .map((player) => ({ player, team, minYear }));
  });
}

/** "2027", "2026/27", "2026/2027", "2026-27": the first year of a season's name and, of a winter season, the second. */
const SEASON_YEARS = /(\d{4})(?:\s*[/–-]\s*(?:\d{4}|\d{2})(?!\d))?/;

/** The calendar years the games of a season of that name fall in; none for a name without a year. */
export function seasonYears(seasonName: string): number[] {
  const found = SEASON_YEARS.exec(seasonName);
  if (!found) return [];
  const first = Number(found[1]);
  return found[0] === found[1] ? [first] : [first, first + 1];
}

/** How the warning starts: the letter's comparison of reasons leaves a text that starts so out. */
export const SEASON_YEAR_WARNING_HEAD = "Brīdinājums: gads neatbilst sezonai";
const WARNED_DATES = 3;

/** Games whose year is not the season's, said in one line for the check and the run's row; null when all fit. */
export function seasonYearWarning(gameDates: readonly string[], seasonName: string): string | null {
  const years = seasonYears(seasonName);
  const outside = years.length === 0 ? [] : gameDates.filter((date) => !years.includes(Number(date.slice(0, 4)))).sort();
  if (outside.length === 0) return null;
  const dates = outside.slice(0, WARNED_DATES).map((date) => formatIsoBirthdate(date)).join(", ");
  // "; " parts the reasons of a row, so a name must not bring one in.
  const name = seasonName.replaceAll(";", ",");
  return `${SEASON_YEAR_WARNING_HEAD} „${name}”, spēles: ${outside.length} (${dates}${outside.length > WARNED_DATES ? " …" : ""})`;
}

/** Opponents without a logo are looked for in games this many days ahead. */
export const LOGO_LOOKAHEAD_DAYS = 30;

/** Opponents of the games of the coming month that have no logo, each once, with the first such game. A cancelled game
 *  is not coming. */
export function opponentsWithoutLogo<
  G extends Pick<Game, "date" | "startTime" | "status" | "homeOpponentId" | "awayOpponentId">,
  O extends Pick<typeof opponents.$inferSelect, "id" | "logoPhotoId">,
>(allGames: readonly G[], allOpponents: readonly O[], today: string): { opponent: O; game: G }[] {
  const until = addWallClockMinutes({ date: today, time: "00:00" }, LOGO_LOOKAHEAD_DAYS * 24 * 60).date;
  const bare = new Map(allOpponents.filter((opponent) => opponent.logoPhotoId === null).map((opponent) => [opponent.id, opponent]));
  const found = new Map<number, { opponent: O; game: G }>();
  const coming = allGames.filter((game) => game.status !== "cancelled" && game.date >= today && game.date <= until)
    .sort((a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime));
  for (const game of coming) {
    for (const id of [game.homeOpponentId, game.awayOpponentId]) {
      const opponent = id === null ? undefined : bare.get(id);
      if (opponent && !found.has(opponent.id)) found.set(opponent.id, { opponent, game });
    }
  }
  return [...found.values()];
}
