import "server-only";

import { eq, gte, inArray, isNotNull, or, sql } from "drizzle-orm";

import { db } from "@/db/client";
import {
  championships, entries, entryTeams, events, gameEvents, gameLineups, games, opponents, players, seasons, sports, staff, teamRosters, teams,
} from "@/db/schema";
import { gameWarnings } from "@/lib/admin-game-warnings";
import { loadGameLines } from "@/lib/admin-sports-data";
import { rosterSeasonChoices } from "@/lib/admin-roster-seasons";
import { formatFullDate } from "@/lib/date-display";
import {
  eventBooking, finishedCurrentChampionships, gameBooking, gamesWithoutScore, namesakes, playersWithoutTeam, staffPlayerMismatches,
  teamSportMismatches, venueClashes,
} from "@/lib/rules/warnings";
import { currentSeasonIds } from "@/lib/rules/season";
import { hasEventEnded, hasGameStarted } from "@/lib/rules/time";

// What the admin home (Sākums) shows: warnings and hints about the club's data. Nothing is stored; every check is a
// rule of src/lib/rules/warnings.ts applied to rows read now. Games, protocols and entries are those of current
// championships, so the reading stays small; clashes look at what is still to come.

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const RIGA_DATE = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Riga", year: "numeric", month: "2-digit", day: "2-digit" });
/** Rows per query: SQLite refuses very long lists of bound numbers. */
const IN_LIST_CHUNK = 500;
/** More rows than this in one block are summed up as "un vēl N". */
export const ATTENTION_GROUP_LIMIT = 20;

export type AttentionLink = { label: string; href: string };
export type AttentionItem = { key: string; text: string; links: AttentionLink[] };
export type AttentionGroupKey = keyof typeof GROUP_TITLES;
export type AttentionGroup = { key: AttentionGroupKey; title: string; items: AttentionItem[]; hiddenCount: number };
export type ScorelessGame = { id: number; title: string; when: string; championship: string };

/** Played games without a score listed on the home; the rest is summed up. */
export const SCORELESS_LIST_LIMIT = 40;

export type Attention = {
  warnings: AttentionGroup[];
  hints: AttentionGroup[];
  gamesWithoutScore: ScorelessGame[];
  /** Games without a score beyond the list ("un vēl N"). */
  hiddenScorelessCount: number;
};

const GROUP_TITLES = {
  goals: "Vārti protokolā nesakrīt ar rezultātu",
  outside: "Notikumā minēts spēlētājs, kura nav spēles sastāvā",
  side: "Notikuma puse nesakrīt ar spēlētāja pusi sastāvā",
  venue: "Vietu pārklāšanās",
  sport: "Komanda ir cita sporta veida nekā čempionāts",
  withoutTeam: "Spēlētāji bez komandas",
  namesakes: "Vārdabrāļi",
  staffPlayer: "„Arī spēlētājs”: vārds vai dzimšanas datums atšķiras",
  finished: "Aktuāls čempionāts bez nākamajām spēlēm",
  draftSeason: "Ir melnraksta sezona ar sastāviem",
} as const;

function group(key: AttentionGroupKey, items: AttentionItem[]): AttentionGroup[] {
  return items.length === 0 ? [] : [{ key, title: GROUP_TITLES[key], items: items.slice(0, ATTENTION_GROUP_LIMIT), hiddenCount: Math.max(0, items.length - ATTENTION_GROUP_LIMIT) }];
}

function riga(now: number): string {
  return RIGA_DATE.format(new Date(now));
}

async function inChunks<T, Id>(ids: readonly Id[], read: (chunk: Id[]) => Promise<T[]>): Promise<T[]> {
  const rows: T[] = [];
  for (let index = 0; index < ids.length; index += IN_LIST_CHUNK) rows.push(...await read(ids.slice(index, index + IN_LIST_CHUNK)));
  return rows;
}

/** The warnings and the games without a score: what the admin is expected to clear, with the rows they came from. */
async function loadUrgent(now: number) {
  const current = await db.select({
    id: championships.id, name: championships.name, isCurrent: championships.isCurrent, seasonId: championships.seasonId,
    periods: championships.periods, periodMinutes: championships.periodMinutes,
    isScoreless: championships.isScoreless,
  }).from(championships).where(eq(championships.isCurrent, true));
  const championshipIds = current.map((championship) => championship.id);
  const entryRows = championshipIds.length === 0 ? [] : await db.select({ id: entries.id, name: entries.name, championshipId: entries.championshipId })
    .from(entries).where(inArray(entries.championshipId, championshipIds));
  const entryIds = entryRows.map((entry) => entry.id);
  const gameRows = await inChunks(entryIds, (chunk) => db.select().from(games).where(or(inArray(games.homeEntryId, chunk), inArray(games.awayEntryId, chunk))));
  const gameIds = gameRows.map((game) => game.id);
  const [eventRows, lineupRows, opponentRows] = await Promise.all([
    inChunks(gameIds, (chunk) => db.select().from(gameEvents).where(inArray(gameEvents.gameId, chunk))),
    inChunks(gameIds, (chunk) => db.select().from(gameLineups).where(inArray(gameLineups.gameId, chunk))),
    db.select({ id: opponents.id, name: opponents.name }).from(opponents),
  ]);

  const entryName = new Map(entryRows.map((entry) => [entry.id, entry.name]));
  const opponentName = new Map(opponentRows.map((opponent) => [opponent.id, opponent.name]));
  const championshipName = new Map(current.map((championship) => [championship.id, championship.name]));
  const championshipOfEntry = new Map(entryRows.map((entry) => [entry.id, entry.championshipId]));
  type GameRow = (typeof gameRows)[number];
  const sideName = (entryId: number | null, opponentId: number | null) =>
    (entryId !== null ? entryName.get(entryId) : opponentId !== null ? opponentName.get(opponentId) : undefined) ?? "";
  const gameTitle = (game: GameRow) => `${sideName(game.homeEntryId, game.homeOpponentId)} — ${sideName(game.awayEntryId, game.awayOpponentId)}`;
  const gameLink = (game: GameRow): AttentionLink => ({ label: "Atvērt spēli", href: `/admin/speles/${game.id}` });

  const namedPlayerIds = [...new Set([
    ...eventRows.flatMap((event) => [event.playerId, event.secondPlayerId]), ...lineupRows.map((row) => row.playerId),
  ].filter((id): id is number => id !== null))];
  const namedPlayers = await inChunks(namedPlayerIds, (chunk) => db.select({ id: players.id, name: players.name }).from(players).where(inArray(players.id, chunk)));
  const playerNameOf = new Map(namedPlayers.map((player) => [player.id, player.name]));
  const playerName = (playerId: number) => playerNameOf.get(playerId) ?? `Spēlētājs ${playerId}`;

  // The rules of one game's card, applied to every game: the same words, with the game in front.
  const gameWarningItems: Record<"goals" | "outside" | "side", AttentionItem[]> = { goals: [], outside: [], side: [] };
  for (const game of gameRows) {
    const found = gameWarnings({
      game,
      events: eventRows.filter((event) => event.gameId === game.id),
      lineups: lineupRows.filter((row) => row.gameId === game.id),
      playerName,
      clashes: [],
    });
    for (const warning of found) {
      const kind = warning.key.split("-")[0] as keyof typeof gameWarningItems;
      gameWarningItems[kind].push({ key: `${game.id}-${warning.key}`, text: `${gameTitle(game)} (${formatFullDate(game.date)}): ${warning.text}`, links: [gameLink(game)] });
    }
  }

  const warnings = [
    ...group("goals", gameWarningItems.goals),
    ...group("outside", gameWarningItems.outside),
    ...group("side", gameWarningItems.side),
    ...group("venue", await venueClashItems(now)),
    ...group("sport", await sportMismatchItems(entryIds, entryRows)),
  ];

  const championshipIdOf = (game: GameRow) => championshipOfEntry.get(game.homeEntryId ?? game.awayEntryId ?? -1) ?? -1;
  // A championship that keeps no score (small children) has nothing to wait for. This also keeps its games out of the
  // «Sākums» count in the menu, which is made from the same list.
  const scorelessChampionships = new Set(current.filter((championship) => championship.isScoreless).map((championship) => championship.id));
  const allScoreless = gamesWithoutScore(gameRows.filter((game) => !scorelessChampionships.has(championshipIdOf(game))), now);
  const scoreless = allScoreless.slice(0, SCORELESS_LIST_LIMIT).map((game): ScorelessGame => ({
    id: game.id,
    title: gameTitle(game),
    when: `${formatFullDate(game.date)} ${game.startTime}`,
    championship: championshipName.get(championshipIdOf(game)) ?? "",
  }));

  return { warnings, gamesWithoutScore: scoreless, hiddenScorelessCount: allScoreless.length - scoreless.length, current, entryRows, gameRows };
}

/**
 * The number at «Sākums» in the menu: every warning and every game without a score, listed or summed up as "un vēl N".
 * The hints are not counted: some of them (namesakes) cannot be cleared.
 */
export async function countUrgentAttention(now: number = Date.now()): Promise<number> {
  const urgent = await loadUrgent(now);
  return urgent.warnings.reduce((sum, row) => sum + row.items.length + row.hiddenCount, 0)
    + urgent.gamesWithoutScore.length + urgent.hiddenScorelessCount;
}

export async function loadAttention(now: number = Date.now()): Promise<Attention> {
  const { current, entryRows, gameRows, ...urgent } = await loadUrgent(now);
  const hints = [
    ...group("withoutTeam", await withoutTeamItems()),
    ...group("namesakes", await namesakeItems()),
    ...group("staffPlayer", await staffPlayerItems()),
    ...group("draftSeason", await draftSeasonItems()),
    ...group("finished", finishedCurrentChampionships({ championships: current, entries: entryRows, games: gameRows, now }).map((championship) => ({
      key: String(championship.id),
      text: `„${championship.name}” ir atzīmēts kā aktuāls, spēles ir, bet nākamo vairs nav.`,
      links: [{ label: "Atvērt čempionātu", href: `/admin/cempionati/${championship.id}` }],
    }))),
  ];

  return { ...urgent, hints };
}

/** A season fresher than its sport's current one that already has roster rows: made but not yet switched to. */
async function draftSeasonItems(): Promise<AttentionItem[]> {
  const [sportRows, seasonRows, filled] = await Promise.all([
    db.select({ id: sports.id, name: sports.name, currentSeasonId: sports.currentSeasonId }).from(sports),
    db.select({ id: seasons.id, sportId: seasons.sportId, name: seasons.name, sortOrder: seasons.sortOrder }).from(seasons),
    db.selectDistinct({ seasonId: teamRosters.seasonId }).from(teamRosters).where(eq(teamRosters.hasLeft, false)),
  ]);
  const withRosters = new Set(filled.map((row) => row.seasonId));
  return sportRows.flatMap((sport) => rosterSeasonChoices(seasonRows.filter((season) => season.sportId === sport.id), sport.currentSeasonId)
    .filter((season) => season.isDraft && withRosters.has(season.id))
    .map((season) => ({
      key: String(season.id),
      text: `${sport.name}: sezona „${season.name}” ir melnraksts ar sastāviem, tā vēl nav pašreizējā.`,
      links: [{ label: "Atvērt jauno sezonu", href: `/admin/sezonas/veids/${sport.id}/jauna-sezona` }],
    })));
}

/** The Sākums hint: the same rule as the Spēlētāji filter "Bez komandas" (playersWithoutTeam). */
async function withoutTeamItems(): Promise<AttentionItem[]> {
  const [everyone, rosters, allSports] = await Promise.all([
    db.select({ id: players.id, name: players.name, birthdate: players.birthdate, status: players.status }).from(players),
    db.select({ playerId: teamRosters.playerId, seasonId: teamRosters.seasonId, hasLeft: teamRosters.hasLeft }).from(teamRosters),
    db.select({ currentSeasonId: sports.currentSeasonId }).from(sports),
  ]);
  return playersWithoutTeam(everyone, rosters, currentSeasonIds(allSports)).map((player) => ({
    key: String(player.id),
    text: `${player.name} (${formatFullDate(player.birthdate)})`,
    links: [{ label: "Atvērt spēlētāju", href: `/admin/speletaji/${player.id}` }],
  }));
}

async function namesakeItems(): Promise<AttentionItem[]> {
  const everyone = await db.select({ id: players.id, name: players.name, birthdate: players.birthdate }).from(players);
  return namesakes(everyone).map((sameName) => ({
    key: String(sameName[0].id),
    text: `${sameName[0].name}: ${sameName.map((player) => formatFullDate(player.birthdate)).join(", ")}`,
    links: sameName.map((player) => ({ label: `${formatFullDate(player.birthdate)}`, href: `/admin/speletaji/${player.id}` })),
  }));
}

async function staffPlayerItems(): Promise<AttentionItem[]> {
  const alsoPlayers = await db.select({ id: staff.id, name: staff.name, birthdate: staff.birthdate, playerId: staff.playerId })
    .from(staff).where(isNotNull(staff.playerId));
  const linked = await db.select({ id: players.id, name: players.name, birthdate: players.birthdate }).from(players)
    .where(inArray(players.id, alsoPlayers.map((person) => person.playerId).filter((id): id is number => id !== null)));
  return staffPlayerMismatches(alsoPlayers, linked).map(({ staff: person, nameDiffers, birthdateDiffers }) => {
    const player = linked.find((row) => row.id === person.playerId)!;
    const differences = [
      nameDiffers ? `vārds „${person.name}” / „${player.name}”` : null,
      birthdateDiffers ? `dzimšanas datums ${formatFullDate(person.birthdate!)} / ${formatFullDate(player.birthdate)}` : null,
    ].filter(Boolean).join("; ");
    return {
      key: String(person.id),
      text: `${person.name}: ${differences}`,
      links: [{ label: "Atvērt cilvēku", href: `/admin/vadiba/${person.id}` }, { label: "Atvērt spēlētāju", href: `/admin/speletaji/${player.id}` }],
    };
  });
}

/** Entry–team links of current championships where the team plays another sport than the championship. */
async function sportMismatchItems(entryIds: readonly number[], entryRows: readonly { id: number; name: string; championshipId: number }[]): Promise<AttentionItem[]> {
  const links = await inChunks(entryIds, (chunk) => db.select().from(entryTeams).where(inArray(entryTeams.entryId, chunk)));
  if (links.length === 0) return [];
  const [teamRows, championshipRows, seasonRows] = await Promise.all([
    db.select({ id: teams.id, name: teams.name, sportId: teams.sportId }).from(teams),
    db.select({ id: championships.id, seasonId: championships.seasonId }).from(championships),
    db.select({ id: seasons.id, sportId: seasons.sportId }).from(seasons),
  ]);
  return teamSportMismatches({ entryTeams: links, teams: teamRows, entries: entryRows, championships: championshipRows, seasons: seasonRows }).map((link) => ({
    key: `${link.entryId}-${link.teamId}`,
    text: `Pieteikums „${entryRows.find((entry) => entry.id === link.entryId)?.name}”: komanda „${teamRows.find((team) => team.id === link.teamId)?.name}” ir cita sporta veida nekā čempionāts.`,
    links: [{ label: "Atvērt pieteikumu", href: `/admin/cempionati/pieteikums/${link.entryId}` }],
  }));
}

/** Games and events still to come at the same venue that get in each other's way. */
async function venueClashItems(now: number): Promise<AttentionItem[]> {
  // A day back, so a game that began before midnight in Riga and one later today are both read; "started" is decided below.
  const since = riga(now - MS_PER_DAY);
  const [upcomingGames, upcomingEvents] = await Promise.all([
    db.select({ game: games, periods: championships.periods, periodMinutes: championships.periodMinutes }).from(games)
      .innerJoin(entries, eq(entries.id, sql`coalesce(${games.homeEntryId}, ${games.awayEntryId})`))
      .innerJoin(championships, eq(championships.id, entries.championshipId))
      .where(gte(games.date, since)),
    db.select().from(events).where(or(gte(events.date, since), gte(events.endDate, since))),
  ]);
  const bookings = [
    ...upcomingGames.filter(({ game }) => !hasGameStarted(game, now)).flatMap(({ game, periods, periodMinutes }) => gameBooking(game, { periods, periodMinutes }) ?? []),
    ...upcomingEvents.filter((event) => !hasEventEnded(event, now)).map(eventBooking),
  ];
  const clashes = venueClashes(bookings);
  if (clashes.length === 0) return [];
  const gameIds = [...new Set(clashes.flatMap((pair) => [pair.first, pair.second]).filter((booking) => booking.kind === "game").map((booking) => booking.id))];
  const lines = gameIds.length === 0 ? [] : await loadGameLines(inArray(games.id, gameIds));
  const eventTitle = new Map(upcomingEvents.map((event) => [event.id, event.title]));
  const titleOf = (booking: { kind: "game" | "event"; id: number; start: { date: string; time: string } }) => {
    const line = lines.find((row) => row.id === booking.id);
    const title = booking.kind === "game" ? `${line?.home ?? ""} — ${line?.away ?? ""}` : eventTitle.get(booking.id) ?? "";
    return `${title} (${formatFullDate(booking.start.date)} ${booking.start.time})`;
  };
  const linkOf = (booking: { kind: "game" | "event"; id: number }): AttentionLink =>
    booking.kind === "game" ? { label: "Atvērt spēli", href: `/admin/speles/${booking.id}` } : { label: "Atvērt notikumu", href: `/admin/events/${booking.id}` };
  return clashes.map(({ first, second }) => ({
    key: `${first.kind}${first.id}-${second.kind}${second.id}`,
    text: `${titleOf(first)} un ${titleOf(second)}`,
    links: [linkOf(first), linkOf(second)],
  }));
}
