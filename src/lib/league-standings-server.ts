import "server-only";
import { cache } from "react";
import { and, eq, inArray } from "drizzle-orm";

import { db } from "@/db/client";
import { entries, entryAliases, entryTeams, sourceLinks, sources, sports } from "@/db/schema";
import { loadHomeChampionship } from "@/lib/home-championship-server";
import { HOME_SPORT_KEY, homeStandingsLink, STANDINGS_LINK_NAME } from "@/lib/rules/home-championship";
import { homeStandingsTable } from "@/lib/rules/standings-row";
import { getStandings, type StandingRow } from "@/lib/standings";
import { parseLffTeamLink } from "@/lib/sync/parsers/lff/link";

// The homepage's league table: the main championship's table page (rules/home-championship), read live each time it
// is shown. Showing it only reads: it never writes club logos or anything else to the database (plan §7, required
// change 3). Of all the tables on the page, ours is the one with our entry's row, found by the entry's LFF number (a variant or its team link) and
// name variants (rules/standings-row, required change 4). No link, a failed read or no row of ours leave the table
// empty, and the homepage block then hides itself. There is no stand-in table.

/** The LFF source type: club numbers in entry_aliases are kept per source type. */
const LFF_SOURCE_TYPE = "lff" as const;
const TEAM_LINK_NAME = "team";

/** `isOurs` marks our entry's row, which the homepage highlights and scrolls to. */
export type LeagueStandingRow = StandingRow & { isOurs: boolean };

type LeagueStandings = { label: string; standings: LeagueStandingRow[]; url: string; logoUrl?: string | null; isMainLeague?: boolean };

function withDevelopmentTestLeagues(leagues: LeagueStandings[]): LeagueStandings[] {
  if (process.env.NODE_ENV !== "development" || leagues.length === 0) return leagues;
  const example = leagues.find((league) => league.standings.length > 0) ?? leagues[0];
  return [
    ...leagues,
    ...["U18 testa līga", "U14 testa līga", "Attīstības līga"].map((label) => ({
      label,
      standings: example.standings,
      url: example.url,
    })),
  ];
}

/** The table page the homepage shows: of which championship, entry and connection. Null when there is no main
 *  championship or its entries of the main team have no table link. */
export async function loadHomeStandingsLink() {
  const home = await loadHomeChampionship();
  if (!home) return null;
  const [[football], championshipEntries] = await Promise.all([
    db.select({ mainTeamId: sports.mainTeamId }).from(sports).where(eq(sports.key, HOME_SPORT_KEY)),
    db.select({ id: entries.id, championshipId: entries.championshipId }).from(entries).where(eq(entries.championshipId, home.id)),
  ]);
  const entryIds = championshipEntries.map((entry) => entry.id);
  if (!football?.mainTeamId || entryIds.length === 0) return null;
  const [links, entrySources] = await Promise.all([
    db.select().from(entryTeams).where(inArray(entryTeams.entryId, entryIds)),
    db.select({ id: sources.id, entryId: sources.entryId }).from(sources).where(inArray(sources.entryId, entryIds)),
  ]);
  const sourceIds = entrySources.map((source) => source.id);
  const entrySourceLinks = sourceIds.length === 0
    ? []
    : await db.select({ sourceId: sourceLinks.sourceId, name: sourceLinks.name, url: sourceLinks.url }).from(sourceLinks).where(inArray(sourceLinks.sourceId, sourceIds));
  const link = homeStandingsLink({
    championshipId: home.id,
    mainTeamId: football.mainTeamId,
    entries: championshipEntries,
    entryTeams: links,
    sources: entrySources,
    sourceLinks: entrySourceLinks,
  });
  if (!link) return null;
  // The first connection of that entry with this address, as the rule picks it.
  const sourceId = entrySourceLinks
    .filter((row) => row.name === STANDINGS_LINK_NAME && row.url === link.url
      && entrySources.some((source) => source.id === row.sourceId && source.entryId === link.entryId))
    .map((row) => row.sourceId)
    .sort((a, b) => a - b)[0];
  return { ...link, sourceId, championship: home };
}

/** How reading a table page for one entry went. */
export type EntryStandingsRead =
  | { status: "ok"; tables: StandingRow[][]; ours: { tableIndex: number; rowIndex: number } }
  | { status: "noOurRow"; tables: StandingRow[][] }
  | { status: "readFailed"; error: string };

/**
 * Reads the table page and finds the entry's row in it. One reading for the homepage, for «Testēt tabulu» and for the
 * warning of Sākums, so all three say the same. Only reads.
 */
export async function readEntryStandings(entryId: number, url: string, load: typeof getStandings = getStandings): Promise<EntryStandingsRead> {
  const [[entry], aliases, entrySources] = await Promise.all([
    db.select({ name: entries.name }).from(entries).where(eq(entries.id, entryId)),
    db.select({ kind: entryAliases.kind, sourceType: entryAliases.sourceType, value: entryAliases.value }).from(entryAliases).where(eq(entryAliases.ownerId, entryId)),
    db.select({ url: sourceLinks.url }).from(sourceLinks).innerJoin(sources, eq(sources.id, sourceLinks.sourceId))
      .where(and(eq(sources.entryId, entryId), eq(sources.type, LFF_SOURCE_TYPE), eq(sourceLinks.name, TEAM_LINK_NAME))),
  ]);
  // The load also knows our club by the number in the entry's «Komandas lapa» link (sync/match/sides.ts): without it
  // the games would load while the table silently disappears.
  const teamLinkNumbers = entrySources
    .flatMap((link) => parseLffTeamLink(link.url)?.clubId ?? [])
    .map((value) => ({ kind: "external_id" as const, sourceType: LFF_SOURCE_TYPE, value }));
  let tables: StandingRow[][];
  try {
    tables = await load(url);
  } catch (error) {
    return { status: "readFailed", error: error instanceof Error ? error.message : String(error) };
  }
  // The rule compares a row's `name`; the parsed row calls it `team`, as the cards do.
  const named = tables.map((table) => table.map((row) => ({ name: row.team, clubNumber: row.clubNumber })));
  const ours = entry
    ? homeStandingsTable({ url }, { ok: true, tables: named }, { name: entry.name, aliases: [...aliases, ...teamLinkNumbers] }, LFF_SOURCE_TYPE)
    : null;
  return ours ? { status: "ok", tables, ours: { tableIndex: ours.tableIndex, rowIndex: ours.rowIndex } } : { status: "noOurRow", tables };
}

/** The homepage's main championship with its table page, live-fetched; empty when there is no main championship or
 *  its entries of the main team have no table link. */
export async function loadLeagueStandingsForDisplay(): Promise<LeagueStandings[]> {
  const link = await loadHomeStandingsLink();
  if (!link) return [];
  // A failed read or no row of ours: no rows, and the homepage block then hides itself.
  const read = await readEntryStandings(link.entryId, link.url);
  const standings: LeagueStandingRow[] = read.status === "ok"
    ? read.tables[read.ours.tableIndex].map((row, rowIndex) => ({ ...row, isOurs: rowIndex === read.ours.rowIndex }))
    : [];
  const { championship } = link;
  return withDevelopmentTestLeagues([{ label: championship.name, standings, url: link.url, logoUrl: championship.logoUrl, isMainLeague: true }]);
}

export const getLeagueStandingsForDisplay = cache(loadLeagueStandingsForDisplay);
