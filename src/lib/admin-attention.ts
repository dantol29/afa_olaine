import "server-only";

import { and, eq, gte, inArray, isNotNull, lte, or, sql } from "drizzle-orm";

import { db } from "@/db/client";
import {
  championships, entries, entryTeams, events, gameEvents, gameLineups, games, gameSources, opponents, players, seasons, sources, sports, staff, syncRuns,
  teamRosters, teams,
} from "@/db/schema";
import { gameWarnings } from "@/lib/admin-game-warnings";
import { loadGameLines, loadUnlinkedEntryTeams } from "@/lib/admin-sports-data";
import { rosterSeasonChoices } from "@/lib/admin-roster-seasons";
import { formatFullDate } from "@/lib/date-display";
import { formatRunTime } from "@/lib/admin-sync/run-format";
import { teamWithSport } from "@/lib/club-labels";
import { loadHomeStandingsLink, readEntryStandings } from "@/lib/league-standings-server";
import { getStandings } from "@/lib/standings";
import {
  eventBooking, finishedCurrentChampionships, gameBooking, gamesWithoutScore, namesakes, playersWithoutTeam, staffPlayerMismatches,
  venueClashes, LOGO_LOOKAHEAD_DAYS, opponentsWithoutLogo, playersTooOld, staleConnections, standingsAlarm,
  teamGameClashes,
} from "@/lib/rules/warnings";
import { sourceTypeLabel } from "@/lib/source-types";
import { currentSeasonIds } from "@/lib/rules/season";
import { hasEventEnded, hasGameStarted } from "@/lib/rules/time";

// What the admin home (Sākums) shows: warnings and hints about the club's data. Nothing is stored; every check is a
// rule of src/lib/rules/warnings.ts applied to rows read now. Games, protocols and entries are those of current
// championships, so the reading stays small; clashes look at what is still to come.

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const RIGA_DATE = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Riga", year: "numeric", month: "2-digit", day: "2-digit" });
/** Rows per query: SQLite refuses very long lists of bound numbers. */
const IN_LIST_CHUNK = 500;
/** How long Sākums waits for LFF. The site's own reading keeps its longer limits (lff-fetch). */
const STANDINGS_CHECK_TIMEOUT_MS = 4_000;
/** More rows than this in one block are summed up as "un vēl N". */
export const ATTENTION_GROUP_LIMIT = 20;

/** `external`: a page outside the site, opened in its own tab. */
export type AttentionLink = { label: string; href: string; external?: boolean };
export type AttentionItem = { key: string; text: string; links: AttentionLink[] };
export type AttentionGroupKey = keyof typeof GROUP_TITLES;
/** `moreHref`: the page that lists all of the block, for the blocks that have one. */
export type AttentionGroup = { key: AttentionGroupKey; title: string; items: AttentionItem[]; hiddenCount: number; moreHref?: string };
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
  teamClash: "Komandai vienlaikus divas spēles",
  stale: "Avots sen nav izdevies ielādēt",
  standings: "Turnīra tabula mājaslapā netiek rādīta",
  standingsSlow: "Turnīra tabulu neizdevās pārbaudīt",
  tooOld: "Spēlētājs vecāks par komandas vecumu",
  unlinkedTeam: "Pieteikumā nav atzīmēta komanda",
  noLogo: "Pretinieki bez logo",
  withoutTeam: "Spēlētāji bez komandas",
  namesakes: "Vārdabrāļi",
  staffPlayer: "„Arī spēlētājs”: vārds vai dzimšanas datums atšķiras",
  finished: "Aktuāls čempionāts bez nākamajām spēlēm",
  draftSeason: "Ir melnraksta sezona ar sastāviem",
} as const;

const FULL_LISTS: Partial<Record<AttentionGroupKey, string>> = { withoutTeam: "/admin/speletaji?bez=1" };

function group(key: AttentionGroupKey, items: AttentionItem[]): AttentionGroup[] {
  return items.length === 0 ? [] : [{ key, title: GROUP_TITLES[key], items: items.slice(0, ATTENTION_GROUP_LIMIT), hiddenCount: Math.max(0, items.length - ATTENTION_GROUP_LIMIT), moreHref: FULL_LISTS[key] }];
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

  const upcoming = await loadUpcomingGames(now);
  const warnings = [
    ...group("goals", gameWarningItems.goals),
    ...group("outside", gameWarningItems.outside),
    ...group("side", gameWarningItems.side),
    ...group("venue", await venueClashItems(upcoming, now)),
    ...group("teamClash", await teamClashItems(upcoming)),
    ...group("stale", await staleSourceItems(now)),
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

export async function loadAttention(now: number = Date.now(), standingsTimeoutMs: number = STANDINGS_CHECK_TIMEOUT_MS): Promise<Attention> {
  // The homepage table is checked here only, never in loadUrgent: that one runs at every step through the admin menu
  // for the number at «Sākums», and a step through the menu must not wait for LFF. It runs beside the rest and has a
  // short time-out of its own, since a site that does not answer must not hold the page.
  const [{ current, entryRows, gameRows, warnings, ...urgent }, standings] = await Promise.all([loadUrgent(now), standingsItems(standingsTimeoutMs)]);
  const hints = [
    ...group("tooOld", await tooOldItems(now)),
    ...group("unlinkedTeam", await unlinkedTeamItems()),
    ...group("noLogo", await noLogoItems(now)),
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

  return { ...urgent, warnings: [...warnings, ...group(standings.key, standings.items)], hints };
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

/** The same lines as the entry cards of the current championships show (rules/guest.ts). */
async function unlinkedTeamItems(): Promise<AttentionItem[]> {
  const [entryRows, links] = await Promise.all([
    db.select({ id: entries.id, name: entries.name, championshipId: championships.id, championshipName: championships.name, seasonId: seasons.id, sportId: seasons.sportId })
      .from(entries)
      .innerJoin(championships, eq(championships.id, entries.championshipId))
      .innerJoin(seasons, eq(seasons.id, championships.seasonId))
      .where(eq(championships.isCurrent, true))
      .orderBy(championships.id, entries.id),
    db.select({ entryId: entryTeams.entryId, teamId: entryTeams.teamId }).from(entryTeams),
  ]);
  const items = await Promise.all(entryRows.map(async (entry) => {
    const found = await loadUnlinkedEntryTeams({ ...entry, teamIds: links.filter((link) => link.entryId === entry.id).map((link) => link.teamId) });
    return found.length === 0 ? [] : [{
      key: String(entry.id),
      text: `${entry.championshipName}, ${entry.name}: ${found.map((team) => `${team.teamName} — ${team.playerNames.length} spēl.`).join("; ")}`,
      links: [{ label: "Atvērt pieteikumu", href: `/admin/cempionati/pieteikums/${entry.id}` }],
    }];
  }));
  return items.flat();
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

/** Games not yet started, with their championship's regulation. */
async function loadUpcomingGames(now: number) {
  // A day back, so a game that began before midnight in Riga and one later today are both read; "started" is decided below.
  const rows = await db.select({
    game: games, championshipId: championships.id, periods: championships.periods, periodMinutes: championships.periodMinutes,
  }).from(games)
    .innerJoin(entries, eq(entries.id, sql`coalesce(${games.homeEntryId}, ${games.awayEntryId})`))
    .innerJoin(championships, eq(championships.id, entries.championshipId))
    .where(gte(games.date, riga(now - MS_PER_DAY)));
  return rows.filter(({ game }) => !hasGameStarted(game, now));
}

type UpcomingGame = Awaited<ReturnType<typeof loadUpcomingGames>>[number];

/** Coming games that one team or entry cannot both play. */
async function teamClashItems(upcoming: readonly UpcomingGame[]): Promise<AttentionItem[]> {
  const entryIds = [...new Set(upcoming.flatMap(({ game }) => [game.homeEntryId, game.awayEntryId]).filter((id): id is number => id !== null))];
  const [entryRows, links] = await Promise.all([
    inChunks(entryIds, (chunk) => db.select({ id: entries.id, name: entries.name, championshipId: entries.championshipId }).from(entries).where(inArray(entries.id, chunk))),
    inChunks(entryIds, (chunk) => db.select().from(entryTeams).where(inArray(entryTeams.entryId, chunk))),
  ]);
  const clashes = teamGameClashes(upcoming.map(({ game }) => game), entryRows, links, upcoming.map((row) => ({
    id: row.championshipId, periods: row.periods, periodMinutes: row.periodMinutes,
  })));
  if (clashes.length === 0) return [];
  const [lines, teamRows] = await Promise.all([
    loadGameLines(inArray(games.id, [...new Set(clashes.flatMap((pair) => [pair.first.id, pair.second.id]))])),
    db.select({ id: teams.id, name: teams.name, sportName: sports.name }).from(teams).innerJoin(sports, eq(sports.id, teams.sportId)),
  ]);
  const titleOf = (game: { id: number; date: string; startTime: string }) => {
    const line = lines.find((row) => row.id === game.id);
    return `${line?.home ?? ""} — ${line?.away ?? ""} (${formatFullDate(game.date)} ${game.startTime})`;
  };
  return clashes.map(({ first, second, entryId, teamIds }) => {
    const names = teamIds.flatMap((id) => teamRows.filter((team) => team.id === id).map((team) => teamWithSport(team.name, team.sportName)));
    const who = names.join(", ") || entryRows.find((entry) => entry.id === entryId)?.name || "";
    return {
      key: `${first.id}-${second.id}`,
      text: `${who}: ${titleOf(first)} un ${titleOf(second)}`,
      links: [first, second].map((game) => ({ label: "Atvērt spēli", href: `/admin/speles/${game.id}` })),
    };
  });
}

/** Scheduled connections without a successful load for too long. */
async function staleSourceItems(now: number): Promise<AttentionItem[]> {
  const [connections, successes] = await Promise.all([
    db.select({
      id: sources.id, type: sources.type, isEnabled: sources.isEnabled, isScheduled: sources.isScheduled, createdAt: sources.createdAt,
      entryId: sources.entryId, entryName: entries.name,
    }).from(sources).innerJoin(entries, eq(entries.id, sources.entryId)),
    db.select({ sourceId: syncRuns.sourceId, startedAt: sql<number>`max(${syncRuns.startedAt})` }).from(syncRuns)
      .where(eq(syncRuns.status, "success")).groupBy(syncRuns.sourceId),
  ]);
  const runs = successes.map((row) => ({ ...row, status: "success" as const }));
  return staleConnections(connections, runs, now).map(({ connection, lastSuccessAt }) => ({
    key: String(connection.id),
    text: `${sourceTypeLabel(connection.type)} · ${connection.entryName}: ${lastSuccessAt === null
      ? "vēl nav bijusi veiksmīga ielāde"
      : `nav veiksmīgas ielādes kopš ${formatRunTime(lastSuccessAt)}`}`,
    links: [{ label: "Atvērt avotus", href: `/admin/cempionati/pieteikums/${connection.entryId}?tab=avoti` }],
  }));
}

/** The one table the homepage shows, when it has a link and still cannot be shown. */
async function standingsItems(timeoutMs: number): Promise<{ key: "standings" | "standingsSlow"; items: AttentionItem[] }> {
  const link = await loadHomeStandingsLink();
  if (!link) return { key: "standings", items: [] };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), timeoutMs); });
  // The request itself is left to finish or fail on its own: only the page stops waiting for it.
  const read = await Promise.race([readEntryStandings(link.entryId, link.url, getStandings), timedOut]).finally(() => clearTimeout(timer));
  // Late is not "not shown": the site waits longer than this check does.
  const reason = read === null ? "LFF lapa neatbildēja laikā, tāpēc tabula šoreiz nav pārbaudīta." : standingsAlarm(read);
  const key = read === null ? "standingsSlow" : "standings";
  if (reason === null) return { key, items: [] };
  return { key, items: [{
    key: String(link.sourceId),
    text: `${link.championship.name}: ${reason}`,
    links: [
      { label: "Testēt tabulu", href: `/admin/cempionati/pieteikums/${link.entryId}/tabula?avots=${link.sourceId}` },
      { label: "Atvērt pieteikumu", href: `/admin/cempionati/pieteikums/${link.entryId}?tab=avoti` },
    ],
  }] };
}

async function tooOldItems(now: number): Promise<AttentionItem[]> {
  const [rosters, teamRows, sportRows, seasonRows, playerRows] = await Promise.all([
    db.select().from(teamRosters).where(eq(teamRosters.hasLeft, false)),
    db.select({ id: teams.id, name: teams.name, sportId: teams.sportId, isActive: teams.isActive }).from(teams),
    db.select({ id: sports.id, name: sports.name, currentSeasonId: sports.currentSeasonId }).from(sports),
    db.select({ id: seasons.id, name: seasons.name }).from(seasons),
    db.select({ id: players.id, name: players.name, birthdate: players.birthdate }).from(players),
  ]);
  return playersTooOld({ rosters, teams: teamRows, sports: sportRows, seasons: seasonRows, players: playerRows, today: riga(now) })
    .map(({ player, team, minYear }) => ({
      key: `${team.id}-${player.id}`,
      text: `${player.name} (${formatFullDate(player.birthdate)}) — ${sportRows.find((sport) => sport.id === team.sportId)?.name} ${team.name}: komandā no ${minYear}. gada dzimušie`,
      links: [
        { label: "Atvērt sastāvu", href: `/admin/komandas/${team.id}?tab=sastavs` },
        { label: "Atvērt spēlētāju", href: `/admin/speletaji/${player.id}` },
      ],
    }));
}

async function noLogoItems(now: number): Promise<AttentionItem[]> {
  const today = riga(now);
  const [coming, opponentRows] = await Promise.all([
    db.select().from(games).where(and(gte(games.date, today), lte(games.date, riga(now + (LOGO_LOOKAHEAD_DAYS + 1) * MS_PER_DAY)))),
    db.select({ id: opponents.id, name: opponents.name, logoPhotoId: opponents.logoPhotoId, sportName: sports.name })
      .from(opponents).innerJoin(sports, eq(sports.id, opponents.sportId)),
  ]);
  const found = opponentsWithoutLogo(coming, opponentRows, today);
  if (found.length === 0) return [];
  const gameIds = found.map(({ game }) => game.id);
  const [lines, pages] = await Promise.all([
    loadGameLines(inArray(games.id, gameIds)),
    // The organiser's page of the game shows both teams' pictures: a place to take the missing one from.
    db.select({ gameId: gameSources.gameId, url: gameSources.url, type: sources.type }).from(gameSources)
      .innerJoin(sources, eq(sources.id, gameSources.sourceId)).where(and(inArray(gameSources.gameId, gameIds), isNotNull(gameSources.url)))
      .orderBy(gameSources.id),
  ]);
  return found.map(({ opponent, game }) => {
    const line = lines.find((row) => row.id === game.id);
    return {
      key: String(opponent.id),
      text: `${opponent.name} (${opponent.sportName}) · ${formatFullDate(game.date)}, ${line?.home ?? ""} — ${line?.away ?? ""}`,
      links: [
        // One page per source type: our two teams' links to a game of both lead to the same pictures.
        ...[...new Map(pages.filter((page) => page.gameId === game.id).map((page) => [page.type, page.url!])).entries()]
          .map(([type, href]) => ({ label: `Spēle ${sourceTypeLabel(type)} lapā`, href, external: true })),
        { label: "Pievienot logo", href: `/admin/pretinieki/${opponent.id}` },
      ],
    };
  });
}

/** Games and events still to come at the same venue that get in each other's way. */
async function venueClashItems(upcomingGames: readonly UpcomingGame[], now: number): Promise<AttentionItem[]> {
  const since = riga(now - MS_PER_DAY);
  const upcomingEvents = await db.select().from(events).where(or(gte(events.date, since), gte(events.endDate, since)));
  const bookings = [
    ...upcomingGames.flatMap(({ game, championshipId, periods, periodMinutes }) => gameBooking(game, { id: championshipId, periods, periodMinutes }) ?? []),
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
