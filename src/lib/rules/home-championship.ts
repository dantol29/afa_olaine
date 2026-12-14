// The homepage's main championship and the address of its league table. The homepage shows football only.
// - Main championship: a current, non-friendly football championship with an entry of the main football team; the
//   first by sort_order (empty ones after filled ones), equal ones by creation, then record number. «Padarīt par
//   galveno» on Čempionāti gives the chosen one sort_order 1 and every other none.
// - A write that changes who may be it keeps the main one while it may still be it (a former main one with an old
//   sort_order does not take the place back); only when it may not, the next one by the rule takes over.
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

type HomeCandidate = Pick<Championship, "id" | "sortOrder" | "createdAt">;

/** The order among the candidates: by sort_order (empty ones after filled ones), equal ones by creation, then number. */
function compareHomeCandidates(a: HomeCandidate, b: HomeCandidate): number {
  if ((a.sortOrder === null) !== (b.sortOrder === null)) return a.sortOrder === null ? 1 : -1;
  return (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.createdAt - b.createdAt || a.id - b.id;
}

export type HomeData = {
  sports: readonly Pick<Sport, "id" | "key" | "mainTeamId">[];
  seasons: readonly Pick<Season, "id" | "sportId">[];
  championships: readonly Pick<Championship, "id" | "seasonId" | "isCurrent" | "isFriendly" | "sortOrder" | "createdAt">[];
  entries: readonly HomeEntry[];
  entryTeams: readonly EntryTeam[];
};

/** The championships that may be the main one, in no particular order. */
export function homeChampionshipCandidates(data: HomeData): HomeData["championships"][number][] {
  const football = data.sports.find((sport) => sport.key === HOME_SPORT_KEY);
  const mainTeamId = football?.mainTeamId ?? null;
  if (!football || mainTeamId === null) return [];
  const footballSeasons = new Set(data.seasons.filter((season) => season.sportId === football.id).map((season) => season.id));
  return data.championships.filter(
    (championship) =>
      footballSeasons.has(championship.seasonId) &&
      championship.isCurrent &&
      !championship.isFriendly &&
      teamEntriesOf(championship.id, mainTeamId, data.entries, data.entryTeams).length > 0,
  );
}

export function homeChampionshipId(data: HomeData): number | null {
  return homeChampionshipCandidates(data).sort(compareHomeCandidates)[0]?.id ?? null;
}

/** The main one after a write, as the writes keep it: the one before while it may still be it, else by the rule. */
export function keptHomeChampionshipId(mainBefore: number | null, after: HomeData): number | null {
  if (mainBefore !== null && homeChampionshipCandidates(after).some((candidate) => candidate.id === mainBefore)) return mainBefore;
  return homeChampionshipId(after);
}

/** The admin's actions that can change the main one, as their confirmation windows ask about them. */
export type HomeChange =
  | { kind: "championship"; championshipId: number; isCurrent?: boolean; isFriendly?: boolean }
  | { kind: "entryTeams"; entryId: number; teamIds: readonly number[] }
  | { kind: "entryRemoved"; entryId: number }
  | { kind: "entryMoved"; entryId: number; championshipId: number }
  | { kind: "mainTeam"; sportId: number; teamId: number | null };

function applyHomeChange(data: HomeData, change: HomeChange): HomeData {
  switch (change.kind) {
    case "championship": {
      const { championshipId, ...flags } = change;
      const defined = Object.fromEntries(Object.entries(flags).filter(([, value]) => value !== undefined));
      return { ...data, championships: data.championships.map((row) => (row.id === championshipId ? { ...row, ...defined } : row)) };
    }
    case "entryTeams":
      return {
        ...data,
        entryTeams: [
          ...data.entryTeams.filter((link) => link.entryId !== change.entryId),
          ...change.teamIds.map((teamId) => ({ entryId: change.entryId, teamId })),
        ],
      };
    case "entryRemoved":
      return {
        ...data,
        entries: data.entries.filter((entry) => entry.id !== change.entryId),
        entryTeams: data.entryTeams.filter((link) => link.entryId !== change.entryId),
      };
    case "entryMoved":
      return { ...data, entries: data.entries.map((entry) => (entry.id === change.entryId ? { ...entry, championshipId: change.championshipId } : entry)) };
    case "mainTeam":
      return { ...data, sports: data.sports.map((sport) => (sport.id === change.sportId ? { ...sport, mainTeamId: change.teamId } : sport)) };
  }
}

/** The main championship's name (with its season) now and after a change; null: there is none. */
export type MainChange = { from: string | null; to: string | null };

/** Which championship would be the main one after the change: what its confirmation window says. */
export function homeChampionshipAfter(data: HomeData, change: HomeChange): number | null {
  return keptHomeChampionshipId(homeChampionshipId(data), applyHomeChange(data, change));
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
