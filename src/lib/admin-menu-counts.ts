import "server-only";

import { and, eq, inArray, isNull, max, ne, sql } from "drizzle-orm";

import { db } from "@/db/client";
import {
  championships, clubPages, articles, events, opponents, partners, players, seasons, sources, staff, syncRuns, teams, venues,
} from "@/db/schema";
import { countUrgentAttention } from "@/lib/admin-attention";
import { countDefaultGames, GAME_LIST_LIMIT } from "@/lib/admin-games-data";
import { countOpenProposals } from "@/lib/admin-sync-data";
import { failedInARow } from "@/lib/admin-sync/stats";
import type { MenuCounts } from "@/lib/admin-menu-types";

// The numbers of the left menu. Read on every admin page change, so they only count: the lists in one statement, the
// default games list, the open proposals, the failure mark, and the urgent warnings of the home (the costly part: it
// reads the games of the current championships with their protocols).

async function countLists() {
  return db.get<Record<string, number>>(sql`SELECT
    (SELECT count(*) FROM ${championships}) AS cempionati,
    (SELECT count(*) FROM ${opponents}) AS pretinieki,
    (SELECT count(*) FROM ${venues}) AS vietas,
    (SELECT count(*) FROM ${teams} WHERE ${eq(teams.isActive, true)}) AS komandas,
    (SELECT count(*) FROM ${players}) AS speletaji,
    (SELECT count(*) FROM ${staff}) AS vadiba,
    (SELECT count(*) FROM ${seasons}) AS sezonas,
    (SELECT count(*) FROM ${events}) AS events,
    (SELECT count(*) FROM ${clubPages}) AS "club-pages",
    (SELECT count(*) FROM ${partners}) AS partners,
    (SELECT count(*) FROM ${articles}) AS jaunumi`);
}

/**
 * The last automatic load failed: the newest finished row of some automatic connection did not succeed (error or
 * partial, as the statistics count failures), or the newest finished run broke as a whole.
 */
export async function lastLoadFailed(): Promise<boolean> {
  const automatic = db.select({ id: sources.id }).from(sources).where(and(eq(sources.isEnabled, true), eq(sources.isScheduled, true)));
  const [connectionRows, [run]] = await Promise.all([
    db.select({ status: syncRuns.status }).from(syncRuns).where(inArray(syncRuns.id, db.select({ id: max(syncRuns.id) }).from(syncRuns)
      .where(and(inArray(syncRuns.sourceId, automatic), ne(syncRuns.status, "running"))).groupBy(syncRuns.sourceId))),
    db.select({ status: syncRuns.status, errorText: syncRuns.errorText }).from(syncRuns)
      .where(and(isNull(syncRuns.sourceId), ne(syncRuns.status, "running"))).orderBy(sql`${syncRuns.id} DESC`).limit(1),
  ]);
  return connectionRows.some((row) => failedInARow([row]) > 0) || (run?.status === "error" && run.errorText !== null);
}

export async function loadMenuCounts(now: number = Date.now()): Promise<MenuCounts> {
  const [lists, games, open, urgent, loadFailed] = await Promise.all([
    countLists(), countDefaultGames(), countOpenProposals(), countUrgentAttention(now), lastLoadFailed(),
  ]);
  return {
    lists: { ...lists, speles: Math.min(games, GAME_LIST_LIMIT) },
    areGamesCapped: games > GAME_LIST_LIMIT,
    questions: open.questions,
    suggestions: open.suggestions,
    urgent,
    loadFailed,
  };
}
