import "server-only";
import { cache } from "react";
import { eq, inArray } from "drizzle-orm";

import { db } from "@/db/client";
import { entries, entryTeams, sourceLinks, sources, sports } from "@/db/schema";
import { loadHomeChampionship } from "@/lib/home-championship-server";
import { HOME_SPORT_KEY, homeStandingsLink } from "@/lib/rules/home-championship";
import { getStandings, type StandingRow } from "@/lib/standings";

// The homepage's league table: the main championship's table page (rules/home-championship), read live each time it
// is shown. Showing it only reads: it never writes club logos or anything else to the database (plan §7, required
// change 3). No link, no table; a page that cannot be read shows the table empty. There is no stand-in table.

type LeagueStandings = { label: string; standings: StandingRow[]; url: string; logoUrl?: string | null; isMainLeague?: boolean };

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
  if (!link) return [];

  let standings: StandingRow[] = [];
  try {
    standings = await getStandings(link.url);
  } catch {
    // Shown as an empty table: the homepage block then hides itself.
  }
  return withDevelopmentTestLeagues([{ label: home.name, standings, url: link.url, logoUrl: home.logoUrl, isMainLeague: true }]);
}

export const getLeagueStandingsForDisplay = cache(loadLeagueStandingsForDisplay);
