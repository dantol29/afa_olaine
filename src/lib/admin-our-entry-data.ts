import "server-only";

import { eq, inArray, or } from "drizzle-orm";

import { db } from "@/db/client";
import { championships, entries, games, seasons } from "@/db/schema";
import { compareChampionshipList } from "@/lib/admin-sports-data";
import { readHomeChoice } from "@/lib/home-championship-server";
import { compareLatvian } from "@/lib/ordering";
import { compareSeasonsFreshestFirst } from "@/lib/rules/player-display";
import type { Executor } from "@/lib/write/table-keys";

// What "Tā ir mūsu komanda" offers on an opponent's card: the championships of the opponent's sport, freshest season
// first, each with its entries. The ones where the opponent has games are offered first; «Rādīt visus» shows every
// championship of the sport. Read-only.

export type OurEntryChampionship = {
  id: number; name: string; seasonName: string;
  /** The opponent has games in it (against one of its entries). */
  withGames: boolean;
  entries: { id: number; name: string }[];
};

export async function loadOurEntryChoices(opponentId: number, sportId: number, executor: Executor = db): Promise<OurEntryChampionship[]> {
  const seasonRows = await executor.select({ id: seasons.id, name: seasons.name, sortOrder: seasons.sortOrder }).from(seasons)
    .where(eq(seasons.sportId, sportId));
  if (seasonRows.length === 0) return [];
  const championshipRows = await executor.select({ id: championships.id, name: championships.name, seasonId: championships.seasonId })
    .from(championships).where(inArray(championships.seasonId, seasonRows.map((season) => season.id)));
  const entryRows = championshipRows.length === 0 ? [] : await executor.select({ id: entries.id, name: entries.name, championshipId: entries.championshipId })
    .from(entries).where(inArray(entries.championshipId, championshipRows.map((row) => row.id)));
  const gameRows = await executor.select({ homeEntryId: games.homeEntryId, awayEntryId: games.awayEntryId }).from(games)
    .where(or(eq(games.homeOpponentId, opponentId), eq(games.awayOpponentId, opponentId)));
  const championshipOfEntry = new Map(entryRows.map((row) => [row.id, row.championshipId]));
  const withGames = new Set(gameRows.flatMap((row) => [row.homeEntryId, row.awayEntryId])
    .flatMap((id) => (id === null || !championshipOfEntry.has(id) ? [] : [championshipOfEntry.get(id)!])));
  const seasonOrder = [...seasonRows].sort(compareSeasonsFreshestFirst).map((season) => season.id);
  const compare = compareChampionshipList((await readHomeChoice(executor)).mainId);
  return championshipRows
    .sort((a, b) => seasonOrder.indexOf(a.seasonId) - seasonOrder.indexOf(b.seasonId) || compare(a, b))
    .map((row) => ({
      id: row.id, name: row.name, seasonName: seasonRows.find((season) => season.id === row.seasonId)!.name, withGames: withGames.has(row.id),
      entries: entryRows.filter((entry) => entry.championshipId === row.id).sort((a, b) => compareLatvian(a.name, b.name)).map(({ id, name }) => ({ id, name })),
    }));
}
