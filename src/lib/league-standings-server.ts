import "server-only";
import { cache } from "react";
import { eq, inArray } from "drizzle-orm";

import { db } from "@/db/client";
import { entries, entryAliases, entryTeams, sourceLinks, sources, sports } from "@/db/schema";
import { loadHomeChampionship } from "@/lib/home-championship-server";
import { HOME_SPORT_KEY, homeStandingsLink } from "@/lib/rules/home-championship";
import { homeStandingsTable, type StandingsRead } from "@/lib/rules/standings-row";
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

/** The homepage's main championship with its table page, live-fetched; empty when there is no main championship or
 *  its entries of the main team have no table link. */
export async function loadLeagueStandingsForDisplay(): Promise<LeagueStandings[]> {
  const home = await loadHomeChampionship();
  if (!home) return [];
  const [[football], championshipEntries] = await Promise.all([
    db.select({ mainTeamId: sports.mainTeamId }).from(sports).where(eq(sports.key, HOME_SPORT_KEY)),
    db.select({ id: entries.id, championshipId: entries.championshipId }).from(entries).where(eq(entries.championshipId, home.id)),
  ]);
  const entryIds = championshipEntries.map((entry) => entry.id);
  if (!football?.mainTeamId || entryIds.length === 0) return [];
  const [links, entrySources] = await Promise.all([
    db.select().from(entryTeams).where(inArray(entryTeams.entryId, entryIds)),
    db.select({ id: sources.id, entryId: sources.entryId, type: sources.type }).from(sources).where(inArray(sources.entryId, entryIds)),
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
  if (!link) return [];

  // The load also knows our club by the number in the entry's «Komandas lapa» link (sync/match/sides.ts): without it
  // the games would load while the table silently disappears.
  const teamLinkSources = new Set(entrySources.filter((source) => source.entryId === link.entryId && source.type === LFF_SOURCE_TYPE).map((source) => source.id));
  const teamLinkNumbers = entrySourceLinks
    .filter((sourceLink) => sourceLink.name === TEAM_LINK_NAME && teamLinkSources.has(sourceLink.sourceId))
    .flatMap((sourceLink) => parseLffTeamLink(sourceLink.url)?.clubId ?? [])
    .map((value) => ({ kind: "external_id" as const, sourceType: LFF_SOURCE_TYPE, value }));

  const [[entry], aliases] = await Promise.all([
    db.select({ name: entries.name }).from(entries).where(eq(entries.id, link.entryId)),
    db.select({ kind: entryAliases.kind, sourceType: entryAliases.sourceType, value: entryAliases.value }).from(entryAliases).where(eq(entryAliases.ownerId, link.entryId)),
  ]);
  let tables: StandingRow[][] = [];
  let read: StandingsRead<{ name: string; clubNumber: string | null }> = { ok: false };
  try {
    tables = await getStandings(link.url);
    // The rule compares a row's `name`; the parsed row calls it `team`, as the cards do.
    read = { ok: true, tables: tables.map((table) => table.map((row) => ({ name: row.team, clubNumber: row.clubNumber }))) };
  } catch {
    // A failed read: no table, the homepage block then hides itself.
  }
  const ours = entry ? homeStandingsTable(link, read, { name: entry.name, aliases: [...aliases, ...teamLinkNumbers] }, LFF_SOURCE_TYPE) : null;
  const standings: LeagueStandingRow[] = ours
    ? tables[ours.tableIndex].map((row, rowIndex) => ({ ...row, isOurs: rowIndex === ours.rowIndex }))
    : [];
  return withDevelopmentTestLeagues([{ label: home.name, standings, url: link.url, logoUrl: home.logoUrl, isMainLeague: true }]);
}

export const getLeagueStandingsForDisplay = cache(loadLeagueStandingsForDisplay);
