import "server-only";

import { eq } from "drizzle-orm";

import { db } from "@/db/client";
import { championships, entries, entryTeams, seasons, sports } from "@/db/schema";
import { loadPhotoUrls } from "@/lib/public-team-data";
import { cachePublicData } from "@/lib/public-data-cache";
import {
  homeChampionshipAfter, homeChampionshipCandidates, homeChampionshipId, type HomeChange, type HomeData, type MainChange,
} from "@/lib/rules/home-championship";
import type { Executor } from "@/lib/write/table-keys";

export type HomeChampionship = { id: number; name: string; logoUrl: string | null };

/** Everything the main championship's rule reads, and each championship's name as the admin's screens show it. */
export async function readHomeState(executor: Executor) {
  const [allSports, allSeasons, allChampionships, allEntries, links] = await Promise.all([
    executor.select({ id: sports.id, key: sports.key, mainTeamId: sports.mainTeamId }).from(sports),
    executor.select({ id: seasons.id, sportId: seasons.sportId, name: seasons.name }).from(seasons),
    executor.select().from(championships),
    executor.select({ id: entries.id, championshipId: entries.championshipId }).from(entries),
    executor.select().from(entryTeams),
  ]);
  const data: HomeData = { sports: allSports, seasons: allSeasons, championships: allChampionships, entries: allEntries, entryTeams: links };
  const seasonName = new Map(allSeasons.map((season) => [season.id, season.name]));
  const labels = new Map(allChampionships.map((row) => [row.id, `${row.name} (${seasonName.get(row.seasonId)})`]));
  return { data, labels };
}

type HomeState = Awaited<ReturnType<typeof readHomeState>>;

/** The main championship and the ones that may be it, read with the site's rule for the admin's screens and writes. */
export async function readHomeChoice(executor: Executor) {
  const { data, labels } = await readHomeState(executor);
  const candidates = homeChampionshipCandidates(data).map(({ id }) => ({ id, name: labels.get(id)! }));
  return { mainId: homeChampionshipId(data), candidates };
}

/** What a confirmation window says about the main championship: its name now and after the change, or null when the
 *  change keeps it. */
export function mainChangeOf({ data, labels }: HomeState, change: HomeChange): MainChange | null {
  const before = homeChampionshipId(data);
  const after = homeChampionshipAfter(data, change);
  if (after === before) return null;
  return { from: before === null ? null : labels.get(before)!, to: after === null ? null : labels.get(after)! };
}

/** The homepage's main championship (rule: rules/home-championship) with its logo, or null when there is none. The
 *  partner bar shows its logo and the league table is this championship's. */
export async function loadHomeChampionship(): Promise<HomeChampionship | null> {
  const [allSports, allSeasons, currentChampionships, allEntries, links] = await Promise.all([
    db.select({ id: sports.id, key: sports.key, mainTeamId: sports.mainTeamId }).from(sports),
    db.select({ id: seasons.id, sportId: seasons.sportId }).from(seasons),
    db.select().from(championships).where(eq(championships.isCurrent, true)),
    db.select({ id: entries.id, championshipId: entries.championshipId }).from(entries),
    db.select().from(entryTeams),
  ]);
  const id = homeChampionshipId({
    sports: allSports,
    seasons: allSeasons,
    championships: currentChampionships,
    entries: allEntries,
    entryTeams: links,
  });
  const championship = currentChampionships.find((candidate) => candidate.id === id);
  if (!championship) return null;
  const urls = await loadPhotoUrls([championship.logoPhotoId]);
  return {
    id: championship.id,
    name: championship.name,
    logoUrl: championship.logoPhotoId === null ? null : urls.get(championship.logoPhotoId) ?? null,
  };
}

export const getHomeChampionship = cachePublicData("home-championship", loadHomeChampionship);
