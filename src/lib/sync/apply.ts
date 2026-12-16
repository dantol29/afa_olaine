import "server-only";

import { and, desc, eq, inArray, or } from "drizzle-orm";

import {
  auditLog, entries, entryRosters, games, gameSources, opponentProtocols, opponents, photos, playerAliases, players, sources, staff, venues,
} from "@/db/schema";
import { forgetLinkedNumbers, rememberedNumbersOf } from "@/lib/sync/ignored-games";
import { gameOpponentId } from "@/lib/opponent-protocol";
import { bindNewGame } from "@/lib/sync/keys";
import { decideOpponentWrite, opponentHalf, type OpponentPage } from "@/lib/sync/opponent-pages";
import { closeApplied, closeExpired, closeOutdated, markSeen, sweepConnection, upsertProposal, type UpsertOutcome } from "@/lib/sync/proposals/store";
import { isAllowedLogoUrl } from "@/lib/sync/registry";
import type { RunDeps } from "@/lib/sync/run/deps";
import { readConnections } from "@/lib/sync/snapshot";
import { assertRunAlive, type RunHandle } from "@/lib/sync/run/runs";
import type {
  GameBasis, GameDecision, GameWrite, LogoWrite, ProposalDraft, ProtocolRows, RosterDecision, SideRef, SweepScope, SyncSnapshot,
} from "@/lib/sync/types";
import { type AuditWriter, withWrite } from "@/lib/write/audit-write";
import { withServiceWrite } from "@/lib/write/service-write";
import { type Executor, tableName } from "@/lib/write/table-keys";
import { type BasisMismatch, BasisChangedError, findBasisMismatches } from "@/lib/write/write-basis";

// Writing the decisions of a run: one short transaction per game, per entry roster, per logo, and one for the questions
// not tied to a game. Every transaction first checks the run's right to write, then re-reads the basis of the decision
// (what it was made on) and refuses with BasisChangedError on any difference, so the caller re-plans instead of
// overwriting a manual edit. Club data goes through the audit writer as the sync of one connection; proposals through
// the service writer in the same transaction. No network and no waiting inside a transaction.

export type ApplyContext = {
  deps: Pick<RunDeps, "db" | "now">;
  run: RunHandle;
  /** The snapshot the decision was planned on. */
  snapshot: SyncSnapshot;
  /** Games this run created before: a new game of the same date and sides is not "appeared" because of them. */
  createdGameIds: ReadonlySet<number>;
};

export type ProposalOutcome = { sourceId: number; outcome: UpsertOutcome };

export type ApplyOutcome = {
  gameId: number | null;
  /** New games (the runs' «pievienots» and the statistics' «pievienotas spēles»): not their links, not roster rows. */
  added: number;
  /** The decision changed an existing record (fields, protocol, a link's number, a roster row's position). */
  changed: boolean;
  /** Any journal row was written: public data may have changed. */
  wroteData: boolean;
  proposals: ProposalOutcome[];
};

const noReset = () => {};

async function lastAuditId(executor: Executor): Promise<number> {
  const [row] = await executor.select({ id: auditLog.id }).from(auditLog).orderBy(desc(auditLog.id)).limit(1);
  return row?.id ?? 0;
}

async function disabledSources(executor: Executor, sourceIds: readonly number[]): Promise<BasisMismatch[]> {
  if (sourceIds.length === 0) return [];
  const rows = await executor.select({ id: sources.id, isEnabled: sources.isEnabled }).from(sources).where(inArray(sources.id, [...sourceIds]));
  return sourceIds.filter((id) => !rows.some((row) => row.id === id && row.isEnabled)).map((sourceId) => ({ kind: "source-disabled" as const, sourceId }));
}

const changedField = (field: string, expected: unknown, actual: unknown): BasisMismatch => ({ kind: "value", field, expected, actual });

/** Ids a write points at, by table: each must still exist when it is written (an admin may merge or delete meanwhile). */
export type References = { entries: Set<number>; opponents: Set<number>; venues: Set<number>; players: Set<number>; staff: Set<number> };

export const noReferences = (): References => ({ entries: new Set(), opponents: new Set(), venues: new Set(), players: new Set(), staff: new Set() });

function addId(set: Set<number>, id: number | null | undefined) {
  if (typeof id === "number") set.add(id);
}

function gameReferences(writes: readonly GameWrite[]): References {
  const refs = noReferences();
  for (const write of writes) {
    if (write.kind === "create" || write.kind === "update") {
      const values = write.kind === "create" ? write.values : write.fields;
      addId(refs.entries, values.homeEntryId);
      addId(refs.entries, values.awayEntryId);
      addId(refs.opponents, values.homeOpponentId);
      addId(refs.opponents, values.awayOpponentId);
      addId(refs.venues, values.venueId);
    } else if (write.kind === "replaceProtocol") {
      for (const event of write.protocol.events) {
        addId(refs.players, event.playerId);
        addId(refs.players, event.secondPlayerId);
      }
      for (const lineup of write.protocol.lineups) addId(refs.players, lineup.playerId);
      for (const member of write.protocol.staff) addId(refs.staff, member.staffId);
    }
  }
  return refs;
}

/** One mismatch per referenced id that is gone. */
export async function missingReferences(executor: Executor, refs: References): Promise<BasisMismatch[]> {
  const tables = [
    ["entry", entries, entries.id, refs.entries], ["opponent", opponents, opponents.id, refs.opponents],
    ["venue", venues, venues.id, refs.venues], ["player", players, players.id, refs.players], ["staff", staff, staff.id, refs.staff],
  ] as const;
  const mismatches: BasisMismatch[] = [];
  for (const [field, table, idColumn, ids] of tables) {
    if (ids.size === 0) continue;
    const found = new Set((await executor.select({ id: idColumn }).from(table).where(inArray(idColumn, [...ids]))).map((row) => row.id));
    for (const id of ids) if (!found.has(id)) mismatches.push(changedField(field, id, null));
  }
  return mismatches;
}

type ErrorLike = { code?: unknown; rawCode?: unknown; message?: unknown; cause?: unknown };

/** SQLITE_CONSTRAINT_FOREIGNKEY (extended code 787); drizzle wraps driver errors, so the cause chain is read. */
export function isForeignKeyError(error: unknown): boolean {
  for (let depth = 0, current: unknown = error; depth < 5 && typeof current === "object" && current !== null; depth++) {
    const { code, rawCode, message, cause } = current as ErrorLike;
    if (code === "SQLITE_CONSTRAINT_FOREIGNKEY" || rawCode === 787) return true;
    if (typeof message === "string" && message.includes("FOREIGN KEY constraint failed")) return true;
    current = cause;
  }
  return false;
}

/**
 * A row the write points at vanished between the basis check and the statement: the same as a changed basis, so the
 * game is planned again on fresh data (and skipped the second time) instead of failing the run.
 */
async function withReferencesChecked<Result>(work: () => Promise<Result>): Promise<Result> {
  try {
    return await work();
  } catch (error) {
    if (isForeignKeyError(error)) throw new BasisChangedError([{ kind: "missing" }]);
    throw error;
  }
}

/** Connections of these drafts that are turned off now: their questions are not stored. */
async function enabledDrafts(executor: Executor, drafts: readonly ProposalDraft[]): Promise<ProposalDraft[]> {
  const off = new Set((await disabledSources(executor, [...new Set(drafts.map((draft) => draft.sourceId))])).flatMap((mismatch) =>
    mismatch.kind === "source-disabled" ? [mismatch.sourceId] : []));
  return drafts.filter((draft) => !off.has(draft.sourceId));
}

function sideColumns(side: SideRef, at: "home" | "away") {
  const entry = at === "home" ? games.homeEntryId : games.awayEntryId;
  const opponent = at === "home" ? games.homeOpponentId : games.awayOpponentId;
  return side.kind === "entry" ? eq(entry, side.entryId) : eq(opponent, side.opponentId);
}

/**
 * Numbers of a new game the admin deleted since the snapshot (sync_ignored_games): the game must not come back. The
 * re-plan on a fresh snapshot then drops the row (group.ts).
 */
async function ignoredSince(executor: Executor, writes: readonly GameWrite[]): Promise<BasisMismatch[]> {
  const links = writes.flatMap((write) => (write.kind === "linkAdd" ? [{ sourceId: write.sourceId, externalId: write.externalId }] : []));
  return (await rememberedNumbersOf(executor, links)).map((number) => changedField("sync_ignored_games", null, number));
}

/** Re-reads the basis of a game decision inside the write transaction; throws BasisChangedError on any difference. */
async function checkGameBasis(executor: Executor, basis: GameBasis, writes: readonly GameWrite[], ctx: ApplyContext): Promise<void> {
  const mismatches = await disabledSources(executor, basis.sourceIds);
  mismatches.push(...await missingReferences(executor, gameReferences(writes)));
  if (basis.kind === "known") {
    mismatches.push(...await findBasisMismatches(executor, {
      table: games, key: { id: basis.gameId }, values: basis.values, lastAuditId: basis.lastAuditId,
    }));
  } else {
    for (const link of basis.links) {
      const [taken] = await executor.select({ gameId: gameSources.gameId }).from(gameSources)
        .where(and(eq(gameSources.sourceId, link.sourceId), eq(gameSources.externalId, link.externalId))).limit(1);
      if (taken) mismatches.push(changedField("external_id", null, taken.gameId));
    }
    // A game of this date with these sides (either way round) that neither the snapshot nor this run knew.
    const [home, away] = basis.sides;
    const sameDay = await executor.select({ id: games.id }).from(games).where(and(
      eq(games.date, basis.date),
      or(and(sideColumns(home, "home"), sideColumns(away, "away")), and(sideColumns(away, "home"), sideColumns(home, "away"))),
    ));
    const known = new Set([...ctx.snapshot.games.map((game) => game.id), ...ctx.createdGameIds]);
    for (const game of sameDay) if (!known.has(game.id)) mismatches.push(changedField("game", null, game.id));
    mismatches.push(...await ignoredSince(executor, writes));
  }
  if (mismatches.length > 0) throw new BasisChangedError(mismatches);
}

/** Protocol rows as insert values (the plan's rows carry no ids and no creation time). */
export function protocolValues(rows: ProtocolRows, now: number) {
  return {
    events: rows.events.map((row) => ({ ...row, createdAt: now })),
    lineups: rows.lineups.map((row) => ({ ...row, createdAt: now })),
    staff: rows.staff.map((row) => ({ ...row, createdAt: now })),
    referees: rows.referees.map((row) => ({ ...row, createdAt: now })),
  };
}

/** Id of the journal row the last protocol replacement of a game wrote: the protocol version its questions name. */
async function protocolVersionOf(executor: Executor, gameId: number): Promise<number> {
  const [row] = await executor.select({ id: auditLog.id }).from(auditLog)
    .where(and(eq(auditLog.tableName, tableName(games)), eq(auditLog.recordKey, String(gameId)))).orderBy(desc(auditLog.id)).limit(1);
  return row.id;
}

/** `resolvedSince`: the start of the run; a question the admin answered since then is not asked again by it. */
async function storeDrafts(writer: AuditWriter, drafts: readonly ProposalDraft[], now: number, resolvedSince: number): Promise<ProposalOutcome[]> {
  const outcomes: ProposalOutcome[] = [];
  for (const draft of await enabledDrafts(writer.tx, drafts)) {
    outcomes.push({ sourceId: draft.sourceId, outcome: await upsertProposal(writer.service, writer.tx, draft, now, resolvedSince) });
  }
  return outcomes;
}

/**
 * Writes one game decision. Decisions with writes check their basis first; questions alone do not (they change no
 * data). Questions about a game created here get their keys in the same transaction, and questions that name the
 * protocol this decision writes get its version.
 */
export async function applyGameDecision(decision: GameDecision, ctx: ApplyContext): Promise<ApplyOutcome> {
  return withReferencesChecked(() => withWrite({ actor: "sync", sourceId: decision.actorSourceId, userId: null, afterCommit: noReset }, async (writer) => {
    const now = ctx.deps.now();
    const { tx } = writer;
    await assertRunAlive(tx, ctx.run, now);
    const auditBefore = await lastAuditId(tx);
    if (decision.writes.length > 0) await checkGameBasis(tx, decision.basis, decision.writes, ctx);

    let gameId = decision.gameId;
    let added = 0;
    let changedFrom: number | null = null;
    let version: number | null = null;
    const markChange = async (write: () => Promise<unknown>) => {
      const before = await lastAuditId(tx);
      await write();
      if ((await lastAuditId(tx)) !== before) changedFrom ??= before;
    };
    const requireGame = () => {
      if (gameId === null) throw new Error(`Decision ${decision.groupKey} writes to a game it has not created.`);
      return gameId;
    };
    const linkOf = async (sourceId: number) => {
      const [link] = await tx.select().from(gameSources).where(and(eq(gameSources.gameId, requireGame()), eq(gameSources.sourceId, sourceId))).limit(1);
      return link;
    };
    const numberTaken = async (sourceId: number, externalId: string) => {
      const [taken] = await tx.select({ gameId: gameSources.gameId }).from(gameSources)
        .where(and(eq(gameSources.sourceId, sourceId), eq(gameSources.externalId, externalId))).limit(1);
      return taken && taken.gameId !== gameId ? taken.gameId : null;
    };

    for (const write of decision.writes) {
      switch (write.kind) {
        case "create": {
          const row = await writer.insert(games, { ...write.values, createdAt: now });
          gameId = row.id;
          added += 1;
          break;
        }
        case "linkAdd": {
          // The pair (connection, number) is unique, and a game has one link per connection: either taken since the
          // snapshot means the decision was made on an older state.
          const other = write.externalId === null ? null : await numberTaken(write.sourceId, write.externalId);
          if (other !== null) throw new BasisChangedError([changedField("external_id", null, other)]);
          if (await linkOf(write.sourceId)) throw new BasisChangedError([changedField("game_sources", null, write.sourceId)]);
          await writer.insert(gameSources, {
            gameId: requireGame(), sourceId: write.sourceId, externalId: write.externalId, url: write.url, lastSeenAt: now, createdAt: now,
          });
          await forgetLinkedNumbers(writer.service, tx, [write]);
          break;
        }
        case "linkSeen": {
          const link = await linkOf(write.sourceId);
          if (!link) throw new BasisChangedError([changedField("game_sources", write.sourceId, null)]);
          // last_seen_at is not logged; a changed protocol address is.
          await markChange(() => writer.update(gameSources, { id: link.id }, { lastSeenAt: now, url: write.url }));
          break;
        }
        case "linkNumber": {
          const link = await linkOf(write.sourceId);
          if (!link || link.externalId !== null) throw new BasisChangedError([changedField("external_id", null, link?.externalId ?? null)]);
          const other = await numberTaken(write.sourceId, write.externalId);
          if (other !== null) throw new BasisChangedError([changedField("external_id", null, other)]);
          await markChange(() => writer.update(gameSources, { id: link.id }, { externalId: write.externalId }));
          await forgetLinkedNumbers(writer.service, tx, [write]);
          break;
        }
        case "update":
          await markChange(() => writer.update(games, { id: requireGame() }, write.fields));
          break;
        case "replaceProtocol": {
          const id = requireGame();
          const replace = () => writer.replaceProtocol(id, protocolValues(write.protocol, now));
          if (decision.gameId === null) await replace();
          else await markChange(replace);
          version = await protocolVersionOf(tx, id);
          break;
        }
      }
    }

    const drafts = decision.proposals.flatMap((draft) => {
      let bound = draft;
      if (draft.newGameKey) {
        // Without the game (not created after all) such a question has nothing to be about.
        if (gameId === null) return [];
        bound = bindNewGame(draft, gameId);
      }
      if (draft.versionFromWrite && version !== null) {
        bound = { ...bound, before: { ...(bound.before as Record<string, unknown>), version } };
      }
      return [bound];
    });
    const proposals = await storeDrafts(writer, drafts, now, ctx.run.startedAt);
    await markSeen(writer.service, decision.seen, now);
    await closeOutdated(writer.service, decision.close, now);
    await closeApplied(writer.service, decision.applied ?? [], now);
    await closeExpired(writer.service, decision.expired ?? [], now);
    return {
      gameId, added, changed: changedFrom !== null && decision.gameId !== null, wroteData: (await lastAuditId(tx)) !== auditBefore, proposals,
    };
  }, ctx.deps.db));
}

/**
 * Writes one entry roster decision: new roster rows (only where the player has none yet), positions, the person's
 * number in the source as a player alias (skipped when that number already belongs to someone), and the questions.
 */
export async function applyRosterDecision(decision: RosterDecision, ctx: Omit<ApplyContext, "snapshot" | "createdGameIds">): Promise<ApplyOutcome> {
  return withReferencesChecked(() => withWrite({ actor: "sync", sourceId: decision.sourceId, userId: null, afterCommit: noReset }, async (writer) => {
    const now = ctx.deps.now();
    const { tx } = writer;
    await assertRunAlive(tx, ctx.run, now);
    const auditBefore = await lastAuditId(tx);
    if (decision.writes.length > 0) {
      const mismatches = await disabledSources(tx, [decision.sourceId]);
      const refs = noReferences();
      refs.entries.add(decision.entryId);
      for (const write of decision.writes) if (write.kind !== "rosterUpdate") refs.players.add(write.playerId);
      mismatches.push(...await missingReferences(tx, refs));
      for (const row of decision.basis) {
        mismatches.push(...await findBasisMismatches(tx, { table: entryRosters, key: { id: row.rowId }, values: row.values, lastAuditId: row.lastAuditId }));
      }
      if (mismatches.length > 0) throw new BasisChangedError(mismatches);
    }
    let changed = false;
    for (const write of decision.writes) {
      if (write.kind === "rosterAdd") {
        const [existing] = await tx.select({ id: entryRosters.id }).from(entryRosters)
          .where(and(eq(entryRosters.entryId, decision.entryId), eq(entryRosters.playerId, write.playerId))).limit(1);
        if (existing) throw new BasisChangedError([changedField("entry_rosters", null, existing.id)]);
        await writer.insert(entryRosters, { entryId: decision.entryId, playerId: write.playerId, number: null, position: write.position, createdAt: now });
      } else if (write.kind === "rosterUpdate") {
        const before = await lastAuditId(tx);
        await writer.update(entryRosters, { id: write.rowId }, { position: write.position });
        changed ||= (await lastAuditId(tx)) !== before;
      } else {
        // The number is unique among players: one already known (for anyone) is left as it is.
        const [taken] = await tx.select({ id: playerAliases.id }).from(playerAliases).where(and(
          eq(playerAliases.kind, "external_id"), eq(playerAliases.sourceType, write.sourceType), eq(playerAliases.value, write.value),
        )).limit(1);
        if (!taken) {
          await writer.insert(playerAliases, { ownerId: write.playerId, kind: "external_id", sourceType: write.sourceType, value: write.value, createdAt: now });
        }
      }
    }
    const proposals = await storeDrafts(writer, decision.proposals, now, ctx.run.startedAt);
    return { gameId: null, added: 0, changed, wroteData: (await lastAuditId(tx)) !== auditBefore, proposals };
  }, ctx.deps.db));
}

/**
 * An opponent's logo from the source: a `photos` row with the external address (reused when that address is already
 * a photo) and the opponent's `logo_photo_id`. Skipped (false) when the logo changed since the snapshot or the
 * connection was turned off: the next run decides again.
 */
export async function applyLogo(write: LogoWrite, ctx: Omit<ApplyContext, "snapshot" | "createdGameIds">): Promise<boolean> {
  return withWrite({ actor: "sync", sourceId: write.sourceId, userId: null, afterCommit: noReset }, async (writer) => {
    const now = ctx.deps.now();
    const { tx } = writer;
    await assertRunAlive(tx, ctx.run, now);
    if ((await disabledSources(tx, [write.sourceId])).length > 0) return false;
    // The plan takes only allowed addresses; checked again where the address is written.
    const [conn] = await readConnections(tx, [write.sourceId]);
    if (!conn || !isAllowedLogoUrl(conn, write.url)) return false;
    const [current] = await tx.select({ logoPhotoId: opponents.logoPhotoId, logoUrl: photos.url }).from(opponents)
      .leftJoin(photos, eq(photos.id, opponents.logoPhotoId)).where(eq(opponents.id, write.opponentId)).limit(1);
    if (!current || current.logoPhotoId !== write.before.logoPhotoId || (current.logoUrl ?? null) !== write.before.logoUrl) return false;
    const [existing] = await tx.select({ id: photos.id }).from(photos).where(eq(photos.url, write.url)).limit(1);
    const photoId = existing?.id ?? (await writer.insert(photos, { url: write.url, width: null, height: null, createdAt: now })).id;
    await writer.update(opponents, { id: write.opponentId }, { logoPhotoId: photoId });
    return true;
  }, ctx.deps.db);
}

/**
 * The service copy of one page's opponent half, in its own transaction after the game writes. The link is looked up
 * again by the connection and the game's number (a game created in this run has it by now); no link, another address on
 * it (the game write failed) or a game without an opponent writes nothing.
 */
export async function applyOpponentPage(page: OpponentPage, entryId: number, ctx: Omit<ApplyContext, "snapshot" | "createdGameIds">): Promise<void> {
  return withServiceWrite(async (service, tx) => {
    const now = ctx.deps.now();
    await assertRunAlive(tx, ctx.run, now);
    if ((await disabledSources(tx, [page.sourceId])).length > 0) return;
    const [link] = await tx.select({ id: gameSources.id, gameId: gameSources.gameId, url: gameSources.url }).from(gameSources)
      .where(and(eq(gameSources.sourceId, page.sourceId), eq(gameSources.externalId, page.externalId))).limit(1);
    if (!link || link.url !== page.url) return;
    const [game] = await tx.select({
      homeEntryId: games.homeEntryId, awayEntryId: games.awayEntryId, homeOpponentId: games.homeOpponentId, awayOpponentId: games.awayOpponentId,
    }).from(games).where(eq(games.id, link.gameId)).limit(1);
    if (!game || gameOpponentId(game) === null) return;
    const [row] = await tx.select().from(opponentProtocols).where(eq(opponentProtocols.gameSourceId, link.id)).limit(1);
    const write = decideOpponentWrite(row ?? null, opponentHalf(page.observation, game, entryId), page, now);
    if (write.kind === "insert") await service.insert(opponentProtocols).values({ gameSourceId: link.id, ...write.values });
    else if (write.kind === "update") await service.update(opponentProtocols).set(write.set).where(eq(opponentProtocols.id, row.id));
  }, ctx.deps.db);
}

/** Questions not tied to a game (opponents, venues, "which team is ours"), in one service transaction. */
export async function applyIdentityDrafts(drafts: readonly ProposalDraft[], ctx: Omit<ApplyContext, "snapshot" | "createdGameIds">): Promise<ProposalOutcome[]> {
  if (drafts.length === 0) return [];
  return withServiceWrite(async (service, tx) => {
    const now = ctx.deps.now();
    await assertRunAlive(tx, ctx.run, now);
    const outcomes: ProposalOutcome[] = [];
    for (const draft of await enabledDrafts(tx, drafts)) outcomes.push({ sourceId: draft.sourceId, outcome: await upsertProposal(service, tx, draft, now, ctx.run.startedAt) });
    return outcomes;
  }, ctx.deps.db);
}

/**
 * The sweep of one connection: closes its open questions not confirmed in this run, in the scopes read whole. Skipped
 * (null) when the connection was turned off during the run: its reading no longer speaks for it.
 */
export async function applySweep(
  sourceId: number, scopes: readonly SweepScope[], ctx: Omit<ApplyContext, "snapshot" | "createdGameIds">,
): Promise<number | null> {
  return withServiceWrite(async (service, tx) => {
    const now = ctx.deps.now();
    await assertRunAlive(tx, ctx.run, now);
    if ((await disabledSources(tx, [sourceId])).length > 0) return null;
    return sweepConnection(service, tx, sourceId, scopes, ctx.run.startedAt, now);
  }, ctx.deps.db);
}

