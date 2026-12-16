import "server-only";

import { and, asc, eq, inArray, ne, or } from "drizzle-orm";

import { auditLog, games, gameSources, opponentAliases, opponentProtocols, opponents } from "@/db/schema";
import { requireSport } from "@/lib/admin-club-write";
import {
  AdminInputError, photoIdFor, saveAsAdmin, storeUploads, uploadedFiles, type SaveResult, type StoredUpload,
} from "@/lib/admin-content-write";
import { requireDeletable } from "@/lib/admin-delete-blockers";
import {
  deleteOwnerAlias, insertOwnerAlias, keepOldNameAsAlias, MERGE_STALE_MESSAGE, mergeVersion, type MergePlan, moveAliasesOnMerge,
} from "@/lib/admin-directory-write";
import { parseAliasInput } from "@/lib/admin-input/aliases";
import { mergeMarkOf, removeMergedRecord } from "@/lib/admin-merge/merge-write";
import { countOpenRows, openProposalsReferring, outdateProposalsReferring, rewriteOneGameAnswers } from "@/lib/admin-merge/proposals";
import { parseMergeInput, parseOpponentInput } from "@/lib/admin-input/directory";
import { foldForSearch } from "@/lib/admin-suggestions";
import { parseOpponentProtocol, serializeOpponentProtocol } from "@/lib/opponent-protocol";
import { isLogoManual } from "@/lib/sync/solve/history";
import type { AdminWrite, AuditWriter } from "@/lib/write/audit-write";
import { type Executor, tableName } from "@/lib/write/table-keys";

// Saves of Pretinieki, kept apart from the Server Actions so tests can run them. An opponent belongs to one sport
// for good (a game picks its opponent among its sport's), and its name, with every name variant, is unique within
// that sport. A source number may be shared: an organiser may tell two squads of one club apart only by name ("… - 1"
// and "… - 2"), so numbers are not checked against other opponents. The logo is a shared `photos` row: a new upload
// or "Noņemt logo" only changes the link, the file stays; who set it last is read from the journal.

const UPLOAD_FOLDER = "clubs";

function sameOpponentName(a: string, b: string): boolean {
  return foldForSearch(a) === foldForSearch(b);
}

/** Another opponent of the sport already called `name` (name or variant); null — the name is free. */
async function opponentNamedLike(executor: Executor, sportId: number, name: string, exceptId: number | null): Promise<string | null> {
  const others = await executor.select({ id: opponents.id, name: opponents.name }).from(opponents)
    .where(and(eq(opponents.sportId, sportId), exceptId === null ? undefined : ne(opponents.id, exceptId)));
  const byName = others.find((opponent) => sameOpponentName(opponent.name, name));
  if (byName) return byName.name;
  const variants = await executor.select({ ownerId: opponentAliases.ownerId, value: opponentAliases.value })
    .from(opponentAliases).innerJoin(opponents, eq(opponents.id, opponentAliases.ownerId))
    .where(and(eq(opponentAliases.kind, "name"), eq(opponents.sportId, sportId)));
  const byVariant = variants.find((variant) => variant.ownerId !== exceptId && sameOpponentName(variant.value, name));
  return byVariant ? others.find((opponent) => opponent.id === byVariant.ownerId)?.name ?? null : null;
}

function takenMessage(otherName: string): string {
  return `Šim sporta veidam jau ir pretinieks „${otherName}”. Ja tas ir tas pats, apvienojiet tos ar „Apvienot ar…”.`;
}

async function requireOpponent(executor: Executor, opponentId: number) {
  const [opponent] = await executor.select().from(opponents).where(eq(opponents.id, opponentId));
  if (!opponent) throw new AdminInputError("Pretinieks nav atrasts.");
  return opponent;
}

/** Creates the opponent (opponentId null) or saves its card. */
export async function saveOpponent(opponentId: number | null, formData: FormData, by: AdminWrite): Promise<SaveResult<{ id: number; sportId: number }>> {
  const parsed = parseOpponentInput(formData, opponentId === null);
  if (parsed.error !== undefined) return { error: parsed.error };
  const [logoFile] = uploadedFiles(formData, "logo");

  let uploads: StoredUpload[];
  try {
    uploads = await storeUploads(logoFile ? [logoFile] : [], UPLOAD_FOLDER);
  } catch (error) {
    return { error: (error as Error).message };
  }

  return saveAsAdmin(uploads, by, async (writer) => {
    // undefined leaves the link as it is; null unlinks; the photo row and its file stay either way.
    const logoPhotoId = uploads[0] ? await photoIdFor(writer, uploads[0]) : parsed.removeLogo ? null : undefined;
    if (opponentId === null) {
      const sportId = parsed.sportId as number;
      await requireSport(writer, sportId);
      const taken = await opponentNamedLike(writer.tx, sportId, parsed.name, null);
      if (taken) throw new AdminInputError(takenMessage(taken));
      const { id } = await writer.insert(opponents, { sportId, name: parsed.name, logoPhotoId: logoPhotoId ?? null, createdAt: Date.now() });
      return { id, sportId };
    }
    const existing = await requireOpponent(writer.tx, opponentId);
    const taken = await opponentNamedLike(writer.tx, existing.sportId, parsed.name, opponentId);
    if (taken) throw new AdminInputError(takenMessage(taken));
    await writer.update(opponents, { id: opponentId }, { name: parsed.name, logoPhotoId });
    await keepOldNameAsAlias(writer, opponentAliases, opponentId, existing.name, parsed.name, sameOpponentName);
    return { id: opponentId, sportId: existing.sportId };
  });
}

/** Deletes an opponent no game uses; such an opponent is merged into another instead. Its logo file stays. */
export async function deleteOpponent(opponentId: number, by: AdminWrite): Promise<SaveResult<null>> {
  return saveAsAdmin([], by, async (writer) => {
    const [existing] = await writer.tx.select({ id: opponents.id }).from(opponents).where(eq(opponents.id, opponentId));
    if (!existing) return null;
    await requireDeletable(writer, "opponent", opponentId);
    await writer.remove(opponents, { id: opponentId });
    return null;
  });
}

export async function addOpponentAlias(opponentId: number, formData: FormData, by: AdminWrite): Promise<SaveResult<{ id: number }>> {
  const parsed = parseAliasInput(formData);
  if (parsed.error !== undefined) return { error: parsed.error };
  return saveAsAdmin([], by, async (writer) => {
    const opponent = await requireOpponent(writer.tx, opponentId);
    if (parsed.kind === "name") {
      const taken = await opponentNamedLike(writer.tx, opponent.sportId, parsed.value, opponentId);
      if (taken) throw new AdminInputError(takenMessage(taken));
    }
    return insertOwnerAlias(writer, opponentAliases, opponentId, parsed, sameOpponentName);
  });
}

export async function deleteOpponentAlias(aliasId: number, by: AdminWrite): Promise<SaveResult<null>> {
  return saveAsAdmin([], by, async (writer) => {
    await deleteOwnerAlias(writer, opponentAliases, aliasId);
    return null;
  });
}

type OpponentMergeRows = {
  merged: typeof opponents.$inferSelect;
  target: typeof opponents.$inferSelect;
  games: { id: number; homeOpponentId: number | null; awayOpponentId: number | null }[];
  aliasIds: number[];
  proposalIds: number[];
  proposalRows: number;
};

async function readMergeRows(executor: Executor, opponentId: number, targetId: number): Promise<OpponentMergeRows> {
  if (opponentId === targetId) throw new AdminInputError("Pretinieku nevar apvienot pašu ar sevi.");
  const merged = await requireOpponent(executor, opponentId);
  const target = await requireOpponent(executor, targetId);
  if (merged.sportId !== target.sportId) throw new AdminInputError("Apvienot var tikai viena sporta veida pretiniekus.");
  const gameRows = await executor.select({ id: games.id, homeOpponentId: games.homeOpponentId, awayOpponentId: games.awayOpponentId })
    .from(games).where(or(eq(games.homeOpponentId, opponentId), eq(games.awayOpponentId, opponentId)));
  const aliasRows = await executor.select({ id: opponentAliases.id }).from(opponentAliases).where(eq(opponentAliases.ownerId, opponentId));
  const proposalIds = await openProposalsReferring(executor, { table: "opponents", id: opponentId });
  return { merged, target, games: gameRows, aliasIds: aliasRows.map((row) => row.id), proposalIds, proposalRows: await countOpenRows(executor, proposalIds) };
}

function planOf(rows: OpponentMergeRows): MergePlan {
  const gameIds = rows.games.map((game) => game.id);
  return {
    games: gameIds.length,
    events: 0,
    aliases: rows.aliasIds.length,
    proposals: rows.proposalRows,
    version: mergeVersion({ mergedId: rows.merged.id, targetId: rows.target.id, mergedName: rows.merged.name, gameIds, eventIds: [], aliasIds: rows.aliasIds }),
  };
}

/** "Pārbaudīt": what merging `opponentId` into `targetId` moves. Reads only. */
export async function planOpponentMerge(opponentId: number, targetId: number, executor: Executor): Promise<SaveResult<MergePlan>> {
  try {
    return { ok: planOf(await readMergeRows(executor, opponentId, targetId)) };
  } catch (error) {
    if (error instanceof AdminInputError) return { error: error.message };
    throw error;
  }
}

/** Whether the admin chose the opponent's logo: set it last, by the journal (a merge's rows passed over). */
async function logoChosenByAdmin(executor: Executor, opponentId: number): Promise<boolean> {
  const rows = await executor.select().from(auditLog)
    .where(and(eq(auditLog.tableName, tableName(opponents)), eq(auditLog.recordKey, String(opponentId)))).orderBy(asc(auditLog.id));
  const history = rows.map((row) => ({
    id: row.id, actor: row.actor, tableName: row.tableName, action: row.action,
    before: row.beforeJson === null ? null : JSON.parse(row.beforeJson), after: row.afterJson === null ? null : JSON.parse(row.afterJson),
  }));
  return isLogoManual(history);
}

/** The service copies of the merged opponent's protocol pages keep speaking about the games, now the target's. */
async function moveOpponentProtocols(writer: AuditWriter, gameIds: number[], mergedId: number, targetId: number): Promise<void> {
  if (gameIds.length === 0) return;
  const records = await writer.tx.select({ id: opponentProtocols.id, data: opponentProtocols.data }).from(opponentProtocols)
    .innerJoin(gameSources, eq(gameSources.id, opponentProtocols.gameSourceId)).where(inArray(gameSources.gameId, gameIds));
  for (const record of records) {
    const data = parseOpponentProtocol(record.data);
    if (data?.opponentId !== mergedId) continue;
    await writer.service.update(opponentProtocols).set({ data: serializeOpponentProtocol({ ...data, opponentId: targetId }) })
      .where(eq(opponentProtocols.id, record.id));
  }
}

/**
 * Every row is written with the merge mark: the sync reads none of it as the admin's own choice. One exception: a
 * logo the admin chose for the merged opponent stays the admin's on the target (its own journal goes with the merged
 * opponent), so the sync only proposes another one.
 */
async function moveOpponentRows(writer: AuditWriter, rows: OpponentMergeRows): Promise<void> {
  const { merged, target } = rows;
  const mark = mergeMarkOf(merged.id);
  for (const game of rows.games) {
    await writer.update(games, { id: game.id }, {
      homeOpponentId: game.homeOpponentId === merged.id ? target.id : undefined,
      awayOpponentId: game.awayOpponentId === merged.id ? target.id : undefined,
    }, { mark });
  }
  await moveOpponentProtocols(writer, rows.games.map((game) => game.id), merged.id, target.id);
  await moveAliasesOnMerge(writer, opponentAliases, merged, target, sameOpponentName, mark);
  // The target keeps its own logo; one without a logo takes the merged one's (the same shared photo row).
  if (target.logoPhotoId === null && merged.logoPhotoId !== null) {
    const chosen = await logoChosenByAdmin(writer.tx, merged.id);
    await writer.update(opponents, { id: target.id }, { logoPhotoId: merged.logoPhotoId }, chosen ? {} : { mark });
  }
}

/**
 * "Apvienot": moves the merged opponent's games and variants to the target of the same sport, closes the sync's open
 * questions that name the merged opponent, moves its «Tā ir viena spēle» answers to the target, then deletes it, in one
 * write. Refused when anything to move changed since
 * the admin's "Pārbaudīt".
 */
export async function mergeOpponent(opponentId: number, formData: FormData, by: AdminWrite): Promise<SaveResult<{ targetId: number }>> {
  const parsed = parseMergeInput(formData);
  if (parsed.error !== undefined) return { error: parsed.error };
  return saveAsAdmin([], by, async (writer) => {
    const rows = await readMergeRows(writer.tx, opponentId, parsed.targetId);
    if (planOf(rows).version !== parsed.version) throw new AdminInputError(MERGE_STALE_MESSAGE);
    await moveOpponentRows(writer, rows);
    await outdateProposalsReferring(writer, { table: "opponents", id: opponentId }, Date.now());
    await rewriteOneGameAnswers(writer, { from: { kind: "opponent", opponentId }, to: { kind: "opponent", opponentId: parsed.targetId } });
    await removeMergedRecord(writer, "opponents", opponentId);
    return { targetId: parsed.targetId };
  });
}
