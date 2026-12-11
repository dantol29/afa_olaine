import "server-only";

import { and, asc, eq, inArray, or } from "drizzle-orm";

import { db } from "@/db/client";
import {
  auditLog, championships, entries, entryRosters, gameEvents, gameLineups, games, opponents, photos, playerAliases, players,
  seasons, staff, syncProposals, teamRosters, teams,
} from "@/db/schema";
import { insertPersonAlias } from "@/lib/admin-club-write";
import { AdminInputError, saveAsAdmin, type SaveResult } from "@/lib/admin-content-write";
import { MERGE_STALE_MESSAGE } from "@/lib/admin-directory-write";
import { parsePlayerMergeInput } from "@/lib/admin-input/player-merge";
import { mergeMarkOf, removeMergedRecord } from "@/lib/admin-merge/merge-write";
import {
  choicesProblem, chosenCardValues, keptDateIsApproximate, mergedNoteOf, movedVariants, type PlayerMergeChoices, type PlayerMergeConflict,
  type PlayerMergePlan, type PlayerMergeRows, planPlayerMergeOf, sameName,
} from "@/lib/admin-merge/player-merge-plan";
import { answerPersonTableOf } from "@/lib/admin-merge/proposal-references";
import { countOpenRows, openProposalsReferring, outdateProposalsReferring, rewriteAnswers } from "@/lib/admin-merge/proposals";
import { openProtocolProposalsNaming, rewriteProtocolProposals } from "@/lib/admin-merge/protocol-proposals";
import { readEntryRosterHistory } from "@/lib/sync/solve/history";
import type { ProposalKind } from "@/lib/sync/types";
import type { AuditWriter } from "@/lib/write/audit-write";
import { type Executor, tableName } from "@/lib/write/table-keys";

// "Apvienot spēlētājus" (Spēlētāji → card of A): player B, a duplicate of the same person, is merged into A. The plan
// (player-merge-plan.ts) is shown first; the save rebuilds it from the database inside its transaction, refuses a
// different version, checks the admin's choices and then writes, all as the admin:
// 1. the rows that lose a unique conflict are deleted (the staff link is cleared), so the moves break no unique key;
// 2. B's rows move to A with the merge mark (only the player columns change);
// 3. what the admin picked from B (card fields, the note, empty fields of a kept roster row) is written without the
//    mark: it is the admin's own value;
// 4. variants: B's numbers move, B's repeated names go, the name that did not stay becomes a variant;
// 5. the sync's applied answers naming B name A; open questions about a deleted entry roster row are closed;
// 6. B is deleted, once nothing points at it.
// The public profile /speletaji/B then answers "not found": no redirect.

type AfterCommit = () => void | Promise<void>;

const GONE_MESSAGE = "Spēlētājs, ko apvienot, vairs nav atrasts (varbūt jau apvienots).";

async function requirePlayerRow(executor: Executor, playerId: number, message: string) {
  const [player] = await executor.select().from(players).where(eq(players.id, playerId));
  if (!player) throw new AdminInputError(message);
  return player;
}

const sideName = (row: { entryName: string | null; opponentName: string | null }) => row.entryName ?? row.opponentName ?? "?";

/** "2026-05-31 AFA … — FK …" for each game. */
async function gameLabels(executor: Executor, gameIds: number[]): Promise<Map<number, string>> {
  if (gameIds.length === 0) return new Map();
  const rows = await executor.select({
    id: games.id, date: games.date, homeEntryId: games.homeEntryId, homeOpponentId: games.homeOpponentId,
    awayEntryId: games.awayEntryId, awayOpponentId: games.awayOpponentId,
  }).from(games).where(inArray(games.id, gameIds));
  const entryIds = rows.flatMap((row) => [row.homeEntryId, row.awayEntryId]).filter((id): id is number => id !== null);
  const opponentIds = rows.flatMap((row) => [row.homeOpponentId, row.awayOpponentId]).filter((id): id is number => id !== null);
  const entryNames = new Map((entryIds.length ? await executor.select({ id: entries.id, name: entries.name }).from(entries).where(inArray(entries.id, entryIds)) : []).map((row) => [row.id, row.name]));
  const opponentNames = new Map((opponentIds.length ? await executor.select({ id: opponents.id, name: opponents.name }).from(opponents).where(inArray(opponents.id, opponentIds)) : []).map((row) => [row.id, row.name]));
  const side = (entryId: number | null, opponentId: number | null) => sideName({
    entryName: entryId === null ? null : entryNames.get(entryId) ?? null, opponentName: opponentId === null ? null : opponentNames.get(opponentId) ?? null,
  });
  return new Map(rows.map((row) => [row.id, `${row.date} ${side(row.homeEntryId, row.homeOpponentId)} — ${side(row.awayEntryId, row.awayOpponentId)}`]));
}

/** Rows of `table` of B, and of A under the same unique key (A's other rows are not touched by the merge). */
function withKeptConflicts<Row extends { playerId: number }>(rows: Row[], keptId: number, mergedId: number, keyOf: (row: Row) => string): Row[] {
  const mergedKeys = new Set(rows.filter((row) => row.playerId === mergedId).map(keyOf));
  return rows.filter((row) => row.playerId === mergedId || (row.playerId === keptId && mergedKeys.has(keyOf(row))));
}

/** Applied answers naming B (they will name A); counted by the same reading as `rewriteAnswers`. */
async function countAnswersNaming(executor: Executor, playerId: number): Promise<number> {
  const applied = await executor.select().from(syncProposals)
    .where(and(eq(syncProposals.status, "applied"), inArray(syncProposals.kind, ["unknown_person", "side_unknown"])));
  return applied.filter((row) => {
    if (answerPersonTableOf({ kind: row.kind as ProposalKind, subjectKey: row.subjectKey }) !== "players") return false;
    const after = row.afterJson === null ? null : JSON.parse(row.afterJson) as { answer?: { personId?: unknown } } | null;
    return after?.answer?.personId === playerId;
  }).length;
}

async function readMergeRows(executor: Executor, keptId: number, mergedId: number): Promise<PlayerMergeRows> {
  if (keptId === mergedId) throw new AdminInputError("Spēlētāju nevar apvienot pašu ar sevi.");
  const kept = await requirePlayerRow(executor, keptId, "Spēlētājs nav atrasts.");
  const merged = await requirePlayerRow(executor, mergedId, GONE_MESSAGE);
  const both = [keptId, mergedId];

  const teamRows = withKeptConflicts(
    await executor.select({ row: teamRosters, teamName: teams.name, seasonName: seasons.name }).from(teamRosters)
      .innerJoin(teams, eq(teams.id, teamRosters.teamId)).innerJoin(seasons, eq(seasons.id, teamRosters.seasonId))
      .where(inArray(teamRosters.playerId, both)).then((rows) => rows.map(({ row, teamName, seasonName }) => ({ ...row, label: `${teamName}, ${seasonName}` }))),
    keptId, mergedId, (row) => `${row.teamId}-${row.seasonId}`,
  );
  const entryRows = withKeptConflicts(
    await executor.select({ row: entryRosters, entryName: entries.name, championshipName: championships.name }).from(entryRosters)
      .innerJoin(entries, eq(entries.id, entryRosters.entryId)).innerJoin(championships, eq(championships.id, entries.championshipId))
      .where(inArray(entryRosters.playerId, both)).then((rows) => rows.map(({ row, entryName, championshipName }) => ({ ...row, label: `${entryName}, ${championshipName}` }))),
    keptId, mergedId, (row) => String(row.entryId),
  );
  const lineupRows = withKeptConflicts(
    await executor.select().from(gameLineups).where(inArray(gameLineups.playerId, both)),
    keptId, mergedId, (row) => String(row.gameId),
  );
  const labels = await gameLabels(executor, [...new Set(lineupRows.map((row) => row.gameId))]);
  const events = await executor.select({ id: gameEvents.id, gameId: gameEvents.gameId, playerId: gameEvents.playerId, secondPlayerId: gameEvents.secondPlayerId })
    .from(gameEvents).where(or(eq(gameEvents.playerId, mergedId), eq(gameEvents.secondPlayerId, mergedId)));
  const staffRows = await executor.select({ id: staff.id, name: staff.name, playerId: staff.playerId }).from(staff).where(inArray(staff.playerId, both));
  const aliases = await executor.select().from(playerAliases).where(inArray(playerAliases.ownerId, both));
  const photoIds = [kept.photoId, merged.photoId].filter((id): id is number => id !== null);
  const photoUrls = Object.fromEntries((photoIds.length ? await executor.select({ id: photos.id, url: photos.url }).from(photos).where(inArray(photos.id, photoIds)) : [])
    .map((row) => [row.id, row.url]));

  // Open questions about entry roster rows in a conflict: the deleted row's are closed by the merge.
  const keyedByEntry = new Map<number, number>();
  for (const row of entryRows) keyedByEntry.set(row.entryId, (keyedByEntry.get(row.entryId) ?? 0) + 1);
  const entryRowProposals: Record<number, number> = {};
  for (const row of entryRows.filter((candidate) => keyedByEntry.get(candidate.entryId) === 2)) {
    entryRowProposals[row.id] = await countOpenRows(executor, await openProposalsReferring(executor, { table: "entryRosters", id: row.id }));
  }

  return {
    kept, merged, photoUrls,
    teamRosters: teamRows,
    entryRosters: entryRows,
    lineups: lineupRows.map((row) => ({ ...row, label: labels.get(row.gameId) ?? `#${row.gameId}` })),
    events, staff: staffRows, aliases,
    answers: await countAnswersNaming(executor, mergedId),
    entryRowProposals,
    protocolProposals: (await openProtocolProposalsNaming(executor, mergedId)).length,
  };
}

/** "Pārbaudīt": what merging player `mergedId` into `keptId` does. Reads only. */
export async function planPlayerMerge(keptId: number, mergedId: number, executor: Executor): Promise<SaveResult<PlayerMergePlan>> {
  try {
    return { ok: planPlayerMergeOf(await readMergeRows(executor, keptId, mergedId)) };
  } catch (error) {
    if (error instanceof AdminInputError) return { error: error.message };
    throw error;
  }
}

/** Columns the admin set last on an entry roster row, by its journal (a merge's rows passed over). */
async function entryRowManualFields(executor: Executor, rowId: number): Promise<("number" | "position")[]> {
  const rows = await executor.select().from(auditLog)
    .where(and(eq(auditLog.tableName, tableName(entryRosters)), eq(auditLog.recordKey, String(rowId)))).orderBy(asc(auditLog.id));
  return readEntryRosterHistory(rows.map((row) => ({
    id: row.id, actor: row.actor, tableName: row.tableName, action: row.action,
    before: row.beforeJson === null ? null : JSON.parse(row.beforeJson), after: row.afterJson === null ? null : JSON.parse(row.afterJson),
  })));
}

type Resolved = { conflict: PlayerMergeConflict; keptRowId: number; lostRowId: number };

function resolve(plan: PlayerMergePlan, choices: PlayerMergeChoices): Resolved[] {
  return plan.conflicts.map((conflict) => {
    const side = choices.conflicts[conflict.key];
    return side === "b"
      ? { conflict, keptRowId: conflict.b.rowId, lostRowId: conflict.a.rowId }
      : { conflict, keptRowId: conflict.a.rowId, lostRowId: conflict.b.rowId };
  });
}

/**
 * Empty fields of a kept roster row, filled from the deleted one, written by the admin without the mark (the admin
 * chose to keep them). A team roster is the admin's alone. Of an entry roster row only what the admin had set on the
 * deleted row is copied (its number, which the sync never writes, and a position the admin typed): a position the
 * sync wrote is left for the sync, which writes it again from the source, so it does not become a manual value. A
 * game lineup row is copied nothing: it is a line of the protocol, and the admin's write would freeze the protocol.
 */
async function fillKeptRows(writer: AuditWriter, rows: PlayerMergeRows, resolved: readonly Resolved[]): Promise<void> {
  for (const { conflict, keptRowId, lostRowId } of resolved) {
    if (conflict.table === "team_rosters") {
      const kept = rows.teamRosters.find((row) => row.id === keptRowId)!;
      const lost = rows.teamRosters.find((row) => row.id === lostRowId)!;
      await writer.update(teamRosters, { id: keptRowId }, {
        number: kept.number ?? lost.number ?? undefined,
        position: kept.position ?? lost.position ?? undefined,
        photoId: kept.photoId ?? lost.photoId ?? undefined,
      });
    } else if (conflict.table === "entry_rosters") {
      const kept = rows.entryRosters.find((row) => row.id === keptRowId)!;
      const lost = rows.entryRosters.find((row) => row.id === lostRowId)!;
      const manual = await entryRowManualFields(writer.tx, lostRowId);
      await writer.update(entryRosters, { id: keptRowId }, {
        number: kept.number ?? lost.number ?? undefined,
        position: kept.position ?? (manual.includes("position") ? lost.position ?? undefined : undefined),
      });
    }
  }
}

/** B's variants go to A: numbers move, names A already has go, and the name that did not stay becomes a variant. */
async function moveVariants(writer: AuditWriter, rows: PlayerMergeRows, keptName: string): Promise<void> {
  const { kept, merged } = rows;
  const mark = mergeMarkOf(merged.id);
  const moved = new Set(movedVariants(rows, keptName).map((alias) => alias.id));
  for (const alias of rows.aliases.filter((row) => row.ownerId === merged.id)) {
    // A number of one source type belongs to one player (unique index): A cannot hold B's, so numbers always move.
    if (moved.has(alias.id)) await writer.update(playerAliases, { id: alias.id }, { ownerId: kept.id }, { mark });
    else await writer.remove(playerAliases, { id: alias.id }, { mark });
  }
  const keptVariants = rows.aliases.filter((alias) => alias.ownerId === kept.id || moved.has(alias.id));
  const repeatsName = (value: string) => sameName(value, keptName) || keptVariants.some((alias) => alias.kind === "name" && sameName(alias.value, value));
  const leftName = keptName === kept.name ? merged.name : kept.name;
  if (!repeatsName(leftName)) {
    await insertPersonAlias(writer, playerAliases, kept.id, { kind: "name", sourceType: null, value: leftName }, "Šis variants jau piesaistīts citam spēlētājam.", { mark });
  }
}

async function writeMerge(writer: AuditWriter, rows: PlayerMergeRows, plan: PlayerMergePlan, choices: PlayerMergeChoices): Promise<void> {
  const { kept, merged } = rows;
  const mark = mergeMarkOf(merged.id);
  const resolved = resolve(plan, choices);

  // 1. The rows that lose a conflict, before any move (unique keys).
  for (const { conflict, lostRowId } of resolved) {
    if (conflict.table === "team_rosters") await writer.remove(teamRosters, { id: lostRowId }, { mark });
    else if (conflict.table === "entry_rosters") await writer.remove(entryRosters, { id: lostRowId }, { mark });
    else if (conflict.table === "game_lineups") await writer.remove(gameLineups, { id: lostRowId }, { mark });
    // The other staff record stays, without its player link (possibly a duplicate of the staff, for the admin to see).
    else await writer.update(staff, { id: lostRowId }, { playerId: null }, { mark });
  }
  const lost = new Set(resolved.map((item) => `${item.conflict.table}:${item.lostRowId}`));
  const stays = (table: string, id: number) => !lost.has(`${table}:${id}`);

  // 2. B's rows to A, marked.
  for (const row of rows.teamRosters) {
    if (row.playerId === merged.id && stays("team_rosters", row.id)) await writer.update(teamRosters, { id: row.id }, { playerId: kept.id }, { mark });
  }
  for (const row of rows.entryRosters) {
    if (row.playerId === merged.id && stays("entry_rosters", row.id)) await writer.update(entryRosters, { id: row.id }, { playerId: kept.id }, { mark });
  }
  for (const row of rows.lineups) {
    if (row.playerId === merged.id && stays("game_lineups", row.id)) await writer.update(gameLineups, { id: row.id }, { playerId: kept.id }, { mark });
  }
  // A goal by A assisted by B becomes A's own assist; it stays so: the next protocol from the source resolves both
  // lines to A the same way, so clearing it would only be undone (or, unmarked, freeze the protocol).
  for (const event of rows.events) {
    await writer.update(gameEvents, { id: event.id }, {
      playerId: event.playerId === merged.id ? kept.id : undefined,
      secondPlayerId: event.secondPlayerId === merged.id ? kept.id : undefined,
    }, { mark });
  }
  for (const row of rows.staff) {
    if (row.playerId === merged.id && stays("staff", row.id)) await writer.update(staff, { id: row.id }, { playerId: kept.id }, { mark });
  }

  // 3. The admin's own choices, unmarked.
  const values = chosenCardValues(kept, merged, choices);
  const adminNote = mergedNoteOf(kept, merged, choices.note, keptDateIsApproximate(kept, merged, choices.fields.birthdate));
  await writer.update(players, { id: kept.id }, { ...values, adminNote });
  await fillKeptRows(writer, rows, resolved);

  // 4. Variants.
  await moveVariants(writer, rows, values.name ?? kept.name);

  // 5. The sync's proposals (service rows, no journal).
  await rewriteAnswers(writer, { table: "players", from: merged.id, to: kept.id });
  await rewriteProtocolProposals(writer, { from: merged.id, to: kept.id });
  const now = Date.now();
  for (const { conflict, lostRowId } of resolved) {
    if (conflict.table === "entry_rosters") await outdateProposalsReferring(writer, { table: "entryRosters", id: lostRowId }, now);
  }

  // 6. B, once nothing points at it.
  // The kept player goes into the journal: the merged profile's address leads to theirs (public-profile-data.ts).
  await removeMergedRecord(writer, "players", merged.id, kept.id);
}

/**
 * "Apvienot": merges the chosen player into `keptId` in one write. Refused when anything the plan read changed since
 * the admin's "Pārbaudīt", when a conflict has no choice, or a warning is not confirmed.
 */
export async function mergePlayers(
  keptId: number, formData: FormData, afterCommit: AfterCommit,
): Promise<SaveResult<{ keptId: number; mergedId: number }> & { plan?: PlayerMergePlan }> {
  const parsed = parsePlayerMergeInput(formData);
  if (parsed.error !== undefined) return { error: parsed.error };
  const result = await saveAsAdmin([], afterCommit, async (writer) => {
    const rows = await readMergeRows(writer.tx, keptId, parsed.mergedId);
    const plan = planPlayerMergeOf(rows);
    if (plan.version !== parsed.version) throw new AdminInputError(MERGE_STALE_MESSAGE);
    const problem = choicesProblem(plan, parsed.choices);
    if (problem) throw new AdminInputError(problem);
    await writeMerge(writer, rows, plan, parsed.choices);
    return { keptId, mergedId: parsed.mergedId };
  });
  if ("error" in result && result.error === MERGE_STALE_MESSAGE) {
    // The fresh plan comes with the refusal, so the admin sees what changed without another "Pārbaudīt".
    const fresh = await planPlayerMerge(keptId, parsed.mergedId, db);
    if ("ok" in fresh) return { ...result, plan: fresh.ok };
  }
  return result;
}

/** The pages a merge resets besides the player pages: both profiles (B's now leads to A's). */
export function mergedProfilePaths(keptId: number, mergedId: number): string[] {
  return [`/speletaji/${keptId}`, `/speletaji/${mergedId}`];
}
