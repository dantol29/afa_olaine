import "server-only";

import { and, eq, gte, inArray, lt, ne } from "drizzle-orm";

import { entryRosters, syncProposals } from "@/db/schema";
import { canonicalJson, sweepScopeOf } from "@/lib/sync/keys";
import { REREAD_EXPIRED_MESSAGE } from "@/lib/sync/solve/protocol";
import type { ProposalDraft, ProposalKind, ProposalRef, ProposalStatus, Side, StoredProposal, SweepScope } from "@/lib/sync/types";
import type { ServiceWriter } from "@/lib/write/service-write";
import type { Executor } from "@/lib/write/table-keys";

// Storing the sync's proposals and questions (`sync_proposals`): refresh the open one of the same connection, key and
// kind, skip one the admin already rejected with the same content, otherwise create. JSON is canonical (keys in a fixed
// order), so the same content always gives the same text and a repeat run changes nothing but `last_seen_at`. Service
// table: no audit log. Every function runs inside the caller's transaction (`writer.service` / `withServiceWrite`).
//
// The answer to a "who is it?" / "which side?" question has no column of its own. Whoever applies it (the answer
// step) writes it into `after_json` as `answer`: `{ "personId": number | null, "side": "home" | "away" | null }`, next
// to the question's own `content`, `deferred` and `candidates`. The snapshot reads it back from there.

export type ProposalRow = typeof syncProposals.$inferSelect;
export type StoredAnswer = { personId: number | null; side: Side | null };
export type UpsertOutcome = "created" | "refreshed" | "skippedRejected" | "skippedResolved";

const parseJson = (text: string | null): unknown => (text === null ? null : JSON.parse(text));
const jsonOf = (value: unknown): string | null => (value === null || value === undefined ? null : canonicalJson(value));

/** The answer stored in `after_json.answer` of an applied question; nulls when there is none. */
export function answerOf(after: unknown): StoredAnswer {
  const answer = (after as { answer?: Partial<StoredAnswer> } | null)?.answer;
  const personId = typeof answer?.personId === "number" ? answer.personId : null;
  const side = answer?.side === "home" || answer?.side === "away" ? answer.side : null;
  return { personId, side };
}

export function toStoredProposal(row: ProposalRow): StoredProposal {
  const after = parseJson(row.afterJson);
  const answer = answerOf(after);
  return {
    id: row.id, sourceId: row.sourceId, gameId: row.gameId, kind: row.kind as ProposalKind, subjectKey: row.subjectKey,
    status: row.status as ProposalStatus, before: parseJson(row.beforeJson), after,
    answerPersonId: answer.personId, answerSide: answer.side,
  };
}

const sameSubject = (ref: ProposalRef) =>
  and(eq(syncProposals.sourceId, ref.sourceId), eq(syncProposals.subjectKey, ref.subjectKey), eq(syncProposals.kind, ref.kind));

/**
 * What a rejection is about. A disagreement's "after" also lists the other connections' values (the choices); the
 * admin rejected this connection's own value, so only that decides whether it is asked again.
 */
function rejectionKey(kind: ProposalKind, afterJson: string | null): string | null {
  if (kind !== "sources_disagree" || afterJson === null) return afterJson;
  return jsonOf((JSON.parse(afterJson) as { value?: unknown }).value);
}

/**
 * Stores one draft whose key is final (a new game's key already rendered). Open with the same connection, key and kind:
 * message, before and after are replaced (earlier values are not kept) and `last_seen_at` moves. Rejected with the same
 * canonical `after`: nothing is created. `resolvedSince` (the start of the run): one answered or closed since then is
 * not asked again either, because the draft was made before that answer and the next run decides on fresh data.
 * Otherwise a new open row.
 */
export async function upsertProposal(
  service: ServiceWriter, executor: Executor, draft: ProposalDraft, now: number, resolvedSince?: number,
): Promise<UpsertOutcome> {
  if (draft.subjectKey === "") throw new Error(`A ${draft.kind} proposal without a key cannot be stored.`);
  const ref: ProposalRef = { sourceId: draft.sourceId, subjectKey: draft.subjectKey, kind: draft.kind };
  const values = { message: draft.message, beforeJson: jsonOf(draft.before), afterJson: jsonOf(draft.after) };
  const [open] = await executor.select({ id: syncProposals.id }).from(syncProposals)
    .where(and(sameSubject(ref), eq(syncProposals.status, "open"))).limit(1);
  if (open) {
    await service.update(syncProposals).set({ ...values, gameId: draft.gameId, lastSeenAt: now }).where(eq(syncProposals.id, open.id));
    return "refreshed";
  }
  const rejected = await executor.select({ afterJson: syncProposals.afterJson }).from(syncProposals)
    .where(and(sameSubject(ref), eq(syncProposals.status, "rejected")));
  const rejectedAs = rejectionKey(draft.kind, values.afterJson);
  if (rejected.some((row) => rejectionKey(draft.kind, row.afterJson) === rejectedAs)) return "skippedRejected";
  if (resolvedSince !== undefined) {
    const [resolved] = await executor.select({ id: syncProposals.id }).from(syncProposals)
      .where(and(sameSubject(ref), ne(syncProposals.status, "open"), gte(syncProposals.resolvedAt, resolvedSince))).limit(1);
    if (resolved) return "skippedResolved";
  }
  await service.insert(syncProposals).values({
    sourceId: draft.sourceId, gameId: draft.gameId, kind: draft.kind, subjectKey: draft.subjectKey, ...values,
    status: "open", lastSeenAt: now, createdAt: now,
  });
  return "created";
}

/** Open proposals that are still right: only `last_seen_at` moves. */
export async function markSeen(service: ServiceWriter, refs: readonly ProposalRef[], now: number): Promise<void> {
  for (const ref of refs) {
    await service.update(syncProposals).set({ lastSeenAt: now }).where(and(sameSubject(ref), eq(syncProposals.status, "open")));
  }
}

async function closeOpen(service: ServiceWriter, refs: readonly ProposalRef[], status: "outdated" | "applied", now: number, message?: string): Promise<number> {
  let closed = 0;
  for (const ref of refs) {
    const rows = await service.update(syncProposals).set({ status, resolvedAt: now, ...(message === undefined ? {} : { message }) })
      .where(and(sameSubject(ref), eq(syncProposals.status, "open"))).returning({ id: syncProposals.id });
    closed += rows.length;
  }
  return closed;
}

/** Open proposals made pointless by a decision: closed as outdated. */
export function closeOutdated(service: ServiceWriter, refs: readonly ProposalRef[], now: number): Promise<number> {
  return closeOpen(service, refs, "outdated", now);
}

/** Open "read again" proposals past their time: closed as outdated, the message saying why (seen on the card). */
export function closeExpired(service: ServiceWriter, refs: readonly ProposalRef[], now: number): Promise<number> {
  return closeOpen(service, refs, "outdated", now, REREAD_EXPIRED_MESSAGE);
}

/** Open proposals a decision carried out by itself (a "read again" whose protocol was read): closed as applied. */
export function closeApplied(service: ServiceWriter, refs: readonly ProposalRef[], now: number): Promise<number> {
  return closeOpen(service, refs, "applied", now);
}

const ENTRY_ROSTER_KEY = /^entryroster:(\d+)\|/;

const sameScope = (a: SweepScope, b: SweepScope) => canonicalJson(a) === canonicalJson(b);

/**
 * The sweep of one connection: its open proposals not confirmed in this run (`last_seen_at` before the run began)
 * are closed as outdated when the read they depend on was whole in this run (`scopes`). Returns how many.
 */
export async function sweepConnection(
  service: ServiceWriter, executor: Executor, sourceId: number, scopes: readonly SweepScope[], startedAt: number, now: number,
): Promise<number> {
  if (scopes.length === 0) return 0;
  const stale = await executor.select({ id: syncProposals.id, subjectKey: syncProposals.subjectKey, kind: syncProposals.kind })
    .from(syncProposals)
    .where(and(eq(syncProposals.sourceId, sourceId), eq(syncProposals.status, "open"), lt(syncProposals.lastSeenAt, startedAt)));
  const rosterRowIds = stale.flatMap((row) => {
    const match = row.subjectKey.match(ENTRY_ROSTER_KEY);
    return match ? [Number(match[1])] : [];
  });
  const entryOfRow = new Map<number, number>();
  if (rosterRowIds.length > 0) {
    const rows = await executor.select({ id: entryRosters.id, entryId: entryRosters.entryId }).from(entryRosters).where(inArray(entryRosters.id, rosterRowIds));
    for (const row of rows) entryOfRow.set(row.id, row.entryId);
  }
  const ids = stale.filter((row) => {
    const rowId = row.subjectKey.match(ENTRY_ROSTER_KEY)?.[1];
    const scope = sweepScopeOf(row.subjectKey, row.kind as ProposalKind, rowId === undefined ? undefined : entryOfRow.get(Number(rowId)));
    return scope !== null && scopes.some((candidate) => sameScope(candidate, scope));
  }).map((row) => row.id);
  if (ids.length === 0) return 0;
  await service.update(syncProposals).set({ status: "outdated", resolvedAt: now }).where(and(inArray(syncProposals.id, ids), eq(syncProposals.status, "open")));
  return ids.length;
}
