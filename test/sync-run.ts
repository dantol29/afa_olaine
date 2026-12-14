// Shared set-up of the sync pipeline tests: a real database file with the invented sync data, the recording harness of
// the run tests, a map fetcher of invented pages, and a way to run one whole run (lock, work after the response,
// cache reset) the way the server does.
import { asc, sql } from "drizzle-orm";

import * as schema from "@/db/schema";
import { createMapFetcher, type MapPage } from "@/lib/sync/fetch";
import { runSync } from "@/lib/sync/pipeline";
import { createFileDatabases, createHarness, type Database, type Harness } from "@/lib/sync/run/run-test-support";
import { type RunScope, startSyncRun, type StartSyncRunResult } from "@/lib/sync/run/start";
import { CID, CLUBS, insertSyncData, type SyncData } from "./sync-database";
import { lffProtocolPage, lffTeamPage, type PageClub, type PageEvent, type PageGame, type PageReport, type PageRosterRow } from "./sync-pages";

export type SyncWorld = { main: Database; other: Database; sync: SyncData; harness: Harness; pages: Record<string, MapPage> };

export async function createSyncWorld(options: { orangeFirst?: boolean } = {}): Promise<SyncWorld> {
  const { main, other, data } = await createFileDatabases();
  const sync = await insertSyncData(main, data, options);
  const harness = createHarness(main);
  const pages: Record<string, MapPage> = {};
  harness.deps.fetcher = createMapFetcher(pages);
  return { main, other, sync, harness, pages };
}

/** One whole run as the server does it: the lock, then the work "after the response", then the cache reset. */
export async function runOnce(world: SyncWorld, scope: RunScope = { kind: "all" }): Promise<StartSyncRunResult> {
  let later: (() => Promise<void>) | undefined;
  const answer = await startSyncRun(scope, null, world.harness.deps, runSync, (callback) => {
    later = callback;
  });
  await later?.();
  return answer;
}

export const protocolUrl = (path: string) => `https://lff.lv${path}`;

export function setTeamPage(world: SyncWorld, url: string, club: PageClub, games: PageGame[], roster: PageRosterRow[] = []) {
  world.pages[url] = lffTeamPage({ cid: CID, club, games, roster });
}

export function setProtocol(world: SyncWorld, game: PageGame, events: PageEvent[], referees?: string[], report?: PageReport) {
  world.pages[protocolUrl(game.protocol!)] = lffProtocolPage({
    cid: CID, date: game.date, time: game.time ?? "00:00", home: game.home, away: game.away, venue: game.venue ?? undefined,
    score: game.score ?? null, events, referees, report,
  });
}

/** Rows of the club tables a sync run may touch, and the journal, for "nothing changed" comparisons. */
export async function dumpData(database: Database) {
  const tables = {
    games: schema.games, game_sources: schema.gameSources, game_events: schema.gameEvents, game_lineups: schema.gameLineups,
    game_staff: schema.gameStaff, game_referees: schema.gameReferees, entry_rosters: schema.entryRosters,
    player_aliases: schema.playerAliases, photos: schema.photos, opponents: schema.opponents, venues: schema.venues,
    audit_log: schema.auditLog,
  };
  const dump: Record<string, unknown[]> = {};
  for (const [name, table] of Object.entries(tables)) {
    const rows = await database.select().from(table).orderBy(asc(sql`id`));
    // last_seen_at is the service mark of a link: it moves on every run and is not logged.
    dump[name] = name === "game_sources" ? rows.map((row) => ({ ...row, lastSeenAt: 0 })) : rows;
  }
  return dump;
}

export const runRows = (database: Database) => database.select().from(schema.syncRuns).orderBy(asc(schema.syncRuns.id));
export const proposalRows = (database: Database) => database.select().from(schema.syncProposals).orderBy(asc(schema.syncProposals.id));
export const gameRows = (database: Database) => database.select().from(schema.games).orderBy(asc(schema.games.id));
export const auditRows = (database: Database) => database.select().from(schema.auditLog).orderBy(asc(schema.auditLog.id));

export { CLUBS };
