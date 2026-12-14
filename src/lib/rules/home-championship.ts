// The homepage's main championship and the address of its league table. The homepage shows football only.
// - Main championship: a current, non-friendly football championship with an entry of the main football team; the
//   first by sort_order (empty ones after filled ones), equal ones by creation, then record number.
// - Table address: the 'standings' link of a source of that entry. Several such entries of the main team: the first
//   by record number; inside an entry, the first link by source number. A switched-off source still gives its table.
//   No link: no table block, and no stand-in table.
import type { championships, entries, entryTeams, seasons, sourceLinks, sources, sports } from "@/db/schema";

type Sport = typeof sports.$inferSelect;
type Season = typeof seasons.$inferSelect;
type Championship = typeof championships.$inferSelect;
type Entry = typeof entries.$inferSelect;
type EntryTeam = typeof entryTeams.$inferSelect;
type Source = typeof sources.$inferSelect;
type SourceLink = typeof sourceLinks.$inferSelect;

export const HOME_SPORT_KEY = "football";
/** The LFF link name of a league table page. */
export const STANDINGS_LINK_NAME = "standings";

type HomeEntry = Pick<Entry, "id" | "championshipId">;

/** Entries of the championship linked to the team, by record number. */
function teamEntriesOf(
  championshipId: number,
  teamId: number,
  allEntries: readonly HomeEntry[],
  links: readonly EntryTeam[],
): HomeEntry[] {
  const linked = new Set(links.filter((link) => link.teamId === teamId).map((link) => link.entryId));
  return allEntries
    .filter((entry) => entry.championshipId === championshipId && linked.has(entry.id))
    .sort((a, b) => a.id - b.id);
}

export function homeChampionshipId(data: {
  sports: readonly Pick<Sport, "id" | "key" | "mainTeamId">[];
  seasons: readonly Pick<Season, "id" | "sportId">[];
  championships: readonly Pick<Championship, "id" | "seasonId" | "isCurrent" | "isFriendly" | "sortOrder" | "createdAt">[];
  entries: readonly HomeEntry[];
  entryTeams: readonly EntryTeam[];
}): number | null {
  const football = data.sports.find((sport) => sport.key === HOME_SPORT_KEY);
  const mainTeamId = football?.mainTeamId ?? null;
  if (!football || mainTeamId === null) return null;
  const footballSeasons = new Set(data.seasons.filter((season) => season.sportId === football.id).map((season) => season.id));

  const candidates = data.championships.filter(
    (championship) =>
      footballSeasons.has(championship.seasonId) &&
      championship.isCurrent &&
      !championship.isFriendly &&
      teamEntriesOf(championship.id, mainTeamId, data.entries, data.entryTeams).length > 0,
  );
  candidates.sort((a, b) => {
    if ((a.sortOrder === null) !== (b.sortOrder === null)) return a.sortOrder === null ? 1 : -1;
    return (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.createdAt - b.createdAt || a.id - b.id;
  });
  return candidates[0]?.id ?? null;
}

/** The entry whose table the homepage shows and the table's address, or null when there is none. */
export function homeStandingsLink(data: {
  championshipId: number;
  mainTeamId: number;
  entries: readonly HomeEntry[];
  entryTeams: readonly EntryTeam[];
  sources: readonly Pick<Source, "id" | "entryId">[];
  sourceLinks: readonly Pick<SourceLink, "sourceId" | "name" | "url">[];
}): { entryId: number; url: string } | null {
  for (const entry of teamEntriesOf(data.championshipId, data.mainTeamId, data.entries, data.entryTeams)) {
    const entrySources = data.sources.filter((source) => source.entryId === entry.id).sort((a, b) => a.id - b.id);
    for (const source of entrySources) {
      const link = data.sourceLinks.find((candidate) => candidate.sourceId === source.id && candidate.name === STANDINGS_LINK_NAME);
      if (link) return { entryId: entry.id, url: link.url };
    }
  }
  return null;
}
