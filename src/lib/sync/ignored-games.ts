import "server-only";

import { and, desc, eq, inArray, isNotNull } from "drizzle-orm";

import { db } from "@/db/client";
import { entries, games, gameSources, opponents, sources, syncIgnoredGames, syncProposals } from "@/db/schema";
import { formatFullDate } from "@/lib/date-display";
import { ignoredNumberKey } from "@/lib/sync/keys";
import { type AuditWriter, withWrite } from "@/lib/write/audit-write";
import type { ServiceWriter } from "@/lib/write/service-write";
import { type Executor, toSnapshot } from "@/lib/write/table-keys";

// The memory of games the admin deleted that the sync had brought (sync_ignored_games): by source type and the game's
// number there, so a game shared by two connections of one type is one row. While a row is there, the sync neither
// creates nor links a game for that number (group.ts, and the basis of a new game in apply.ts); the admin sees the
// rows on Ielāde → Ieteikumi → Dzēstās spēles and «Atgriezt» removes one, so the next run creates the game again.
// A link without a number cannot be remembered: such a game comes back. These are service rows: only the admin's «Atgriezt» is journalled.
// Wherever a numbered link is written (a run linking a known game, a «yes, it is this game» answer), that number's row
// is forgotten: the game exists again, and a later delete remembers it afresh. A new game is never created for a
// remembered number, neither by a run (apply.ts) nor by an answer (proposals/answer.ts): the question is outdated.
//
// Known limit: a number is keyed by source type only. LFF numbers are unique across LFF; Viola numbers are unique
// within one Viola site, and the club uses one site. A second Viola site that reused a number would have its game of
// that number dropped too while the row is remembered.

/** A link of a connection to a game, as written: numbers only count. */
export type NumberedLink = { sourceId: number; externalId: string | null };
type TypedNumber = { sourceType: string; externalId: string };

/** The (source type, number) pairs of these links; links without a number or of an unknown connection are left out. */
async function typedNumbersOf(executor: Executor, links: readonly NumberedLink[]): Promise<TypedNumber[]> {
  const numbered = links.filter((link): link is { sourceId: number; externalId: string } => link.externalId !== null);
  if (numbered.length === 0) return [];
  const rows = await executor.select({ id: sources.id, type: sources.type }).from(sources).where(inArray(sources.id, [...new Set(numbered.map((link) => link.sourceId))]));
  const typeOf = new Map(rows.map((row) => [row.id, row.type]));
  return numbered.flatMap((link) => {
    const sourceType = typeOf.get(link.sourceId);
    return sourceType === undefined ? [] : [{ sourceType, externalId: link.externalId }];
  });
}

/** The numbers of these links that are remembered as deleted, as "<type>|<number>". */
export async function rememberedNumbersOf(executor: Executor, links: readonly NumberedLink[]): Promise<string[]> {
  const found: string[] = [];
  for (const { sourceType, externalId } of await typedNumbersOf(executor, links)) {
    const [row] = await executor.select({ id: syncIgnoredGames.id }).from(syncIgnoredGames)
      .where(and(eq(syncIgnoredGames.sourceType, sourceType), eq(syncIgnoredGames.externalId, externalId))).limit(1);
    if (row) found.push(ignoredNumberKey(sourceType, externalId));
  }
  return found;
}

/** After numbered links were written to a game: their numbers are no longer remembered as deleted. */
export async function forgetLinkedNumbers(service: ServiceWriter, executor: Executor, links: readonly NumberedLink[]): Promise<void> {
  for (const { sourceType, externalId } of await typedNumbersOf(executor, links)) {
    await service.delete(syncIgnoredGames).where(and(eq(syncIgnoredGames.sourceType, sourceType), eq(syncIgnoredGames.externalId, externalId)));
  }
}

export type IgnoredGame = { id: number; sourceType: string; externalId: string; label: string; createdAt: number };

/** "2026-05-12 18:00 Home — Away": what the admin saw, since the game row is gone. Team names only. */
async function gameLabel(executor: Executor, game: typeof games.$inferSelect): Promise<string> {
  const entryIds = [game.homeEntryId, game.awayEntryId].filter((id): id is number => id !== null);
  const opponentIds = [game.homeOpponentId, game.awayOpponentId].filter((id): id is number => id !== null);
  const entryRows = entryIds.length === 0 ? [] : await executor.select({ id: entries.id, name: entries.name }).from(entries).where(inArray(entries.id, entryIds));
  const opponentRows = opponentIds.length === 0 ? [] : await executor.select({ id: opponents.id, name: opponents.name }).from(opponents).where(inArray(opponents.id, opponentIds));
  const nameOf = (entryId: number | null, opponentId: number | null) =>
    (entryId !== null ? entryRows.find((row) => row.id === entryId)?.name : opponentRows.find((row) => row.id === opponentId)?.name) ?? "?";
  return `${formatFullDate(game.date)} ${game.startTime} ${nameOf(game.homeEntryId, game.homeOpponentId)} — ${nameOf(game.awayEntryId, game.awayOpponentId)}`;
}

/**
 * Before the game is deleted, in the same transaction: one memory row per (source type, number) of its links (one
 * already there gets this deletion's label and date), and the open "new game" and "is it this game?" questions of those numbers closed as
 * outdated. A game without a numbered link (a manual one, or a link without a number) writes nothing.
 */
export async function rememberDeletedGame(writer: AuditWriter, gameId: number, now: number = Date.now()): Promise<number> {
  const { tx, service } = writer;
  const links = await tx.selectDistinct({ sourceType: sources.type, externalId: gameSources.externalId }).from(gameSources)
    .innerJoin(sources, eq(sources.id, gameSources.sourceId))
    .where(and(eq(gameSources.gameId, gameId), isNotNull(gameSources.externalId)));
  if (links.length === 0) return 0;
  const [game] = await tx.select().from(games).where(eq(games.id, gameId));
  if (!game) return 0;
  const label = await gameLabel(tx, game);
  for (const link of links) {
    // Deleted again (re-linked by hand meanwhile, or a stale row): the label and date of this deletion.
    await service.insert(syncIgnoredGames).values({ sourceType: link.sourceType, externalId: link.externalId!, label, createdAt: now })
      .onConflictDoUpdate({ target: [syncIgnoredGames.sourceType, syncIgnoredGames.externalId], set: { label, createdAt: now } });
  }
  const keys = links.flatMap((link) => {
    const number = ignoredNumberKey(link.sourceType, link.externalId!);
    return [`newgame:${number}`, `same:${number}`];
  });
  await service.update(syncProposals).set({ status: "outdated", resolvedAt: now })
    .where(and(inArray(syncProposals.subjectKey, keys), eq(syncProposals.status, "open")));
  return links.length;
}

/** Every remembered game, the newest first. */
export async function readIgnoredGames(executor: Executor = db): Promise<IgnoredGame[]> {
  return executor.select({
    id: syncIgnoredGames.id, sourceType: syncIgnoredGames.sourceType, externalId: syncIgnoredGames.externalId,
    label: syncIgnoredGames.label, createdAt: syncIgnoredGames.createdAt,
  }).from(syncIgnoredGames).orderBy(desc(syncIgnoredGames.createdAt), desc(syncIgnoredGames.id));
}

/**
 * «Atgriezt»: forgets one deleted game, so the next run creates it again, and journals who did it (the row itself is
 * gone afterwards). False when it was already forgotten: nothing is written.
 */
export async function restoreIgnoredGame(id: number, userId: number, database: Executor = db): Promise<boolean> {
  return withWrite({ actor: "admin", userId, afterCommit: () => {} }, async (writer) => {
    const [removed] = await writer.service.delete(syncIgnoredGames).where(eq(syncIgnoredGames.id, id)).returning();
    if (!removed) return false;
    await writer.recordClick(syncIgnoredGames, { id }, "delete", toSnapshot(syncIgnoredGames, removed), null);
    return true;
  }, database);
}
