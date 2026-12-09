import "server-only";

import { eq } from "drizzle-orm";

import { db } from "@/db/client";
import { championships, entries, entryTeams, seasons, sports } from "@/db/schema";
import { loadPhotoUrls } from "@/lib/public-team-data";
import { cachePublicData } from "@/lib/public-data-cache";
import { homeChampionshipId } from "@/lib/rules/home-championship";

export type HomeChampionship = { id: number; name: string; logoUrl: string | null };

/** The homepage's main championship (rule: rules/home-championship) with its logo, or null when there is none. The
 *  partner bar shows its logo; the games blocks of the homepage start from the same championship. */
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
