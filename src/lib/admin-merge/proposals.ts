import "server-only";

import { and, eq, inArray } from "drizzle-orm";

import { syncProposals } from "@/db/schema";
import { answerPersonTableOf, refersTo, type RecordRef } from "@/lib/admin-merge/proposal-references";
import { canonicalJson, renameNewGameSide } from "@/lib/sync/keys";
import { countCards } from "@/lib/admin-sync/cards";
import { readOpenProposals } from "@/lib/sync/proposals/answer";
import type { ProposalKind, SideRef } from "@/lib/sync/types";
import type { AuditWriter } from "@/lib/write/audit-write";
import type { Executor } from "@/lib/write/table-keys";

// The sync's proposals that still name a record a merge removes. Left alone they break later: "apply" of an open one
// refuses (the record is missing) or writes the old side, and an applied answer naming a removed player is put into
// every later protocol of its game (the sync's snapshot drops an answer naming a missing person, so the admin would
// be asked the same again).
// So a merge, in its own transaction:
// - closes the open proposals that name the removed record (`outdated`); the next run asks again, about the record
//   that stays, if the question still stands;
// - points the applied answers about a removed person at the person that stays: the admin's "it is this one" stays
//   true of the record that now holds that person;
// - moves the applied «Tā ir viena spēle» answers about a removed opponent to the key of the side that replaces it
//   (another opponent, or our entry): the sync finds the answer by a key naming both sides (sync/group.ts).
// Rejected proposals are left as they are: they only keep the sync from asking the same again, and name nothing the
// database would refuse. Service rows: written through `writer.service`, without the journal.

type ProposalRow = typeof syncProposals.$inferSelect;

const parse = (text: string | null): unknown => (text === null ? null : JSON.parse(text));
const contentOf = (row: ProposalRow) => ({ kind: row.kind as ProposalKind, subjectKey: row.subjectKey, before: parse(row.beforeJson), after: parse(row.afterJson) });

/** Ids of the open proposals that name `ref` (in the key or the JSON). Reads only: the plan of a merge counts them. */
export async function openProposalsReferring(executor: Executor, ref: RecordRef): Promise<number[]> {
  const open = await executor.select().from(syncProposals).where(eq(syncProposals.status, "open"));
  return open.filter((row) => refersTo(contentOf(row), ref)).map((row) => row.id);
}

/** What these proposals are on the screens (one person's questions are one row): the number a plan tells. */
export async function countOpenRows(executor: Executor, ids: readonly number[]): Promise<number> {
  if (ids.length === 0) return 0;
  const wanted = new Set(ids);
  return countCards((await readOpenProposals(executor)).filter((view) => wanted.has(view.id)));
}

/** Closes as outdated every open proposal that names `ref`; returns how many. Inside the merge's write. */
export async function outdateProposalsReferring(writer: AuditWriter, ref: RecordRef, now: number): Promise<number> {
  const ids = await openProposalsReferring(writer.tx, ref);
  if (ids.length === 0) return 0;
  await writer.service.update(syncProposals).set({ status: "outdated", resolvedAt: now })
    .where(and(inArray(syncProposals.id, ids), eq(syncProposals.status, "open")));
  return ids.length;
}

/**
 * Applied "who is it?" / "which side?" answers that named person `from` (a player, or a staff member for a staff row
 * of a protocol) now name `to`. Only `after_json.answer.personId` changes; the rest of the row, its status and
 * `resolved_at` stay. Returns how many rows changed. Inside the merge's write.
 */
export async function rewriteAnswers(writer: AuditWriter, change: { table: "players" | "staff"; from: number; to: number }): Promise<number> {
  const applied = await writer.tx.select().from(syncProposals)
    .where(and(eq(syncProposals.status, "applied"), inArray(syncProposals.kind, ["unknown_person", "side_unknown"])));
  let changed = 0;
  for (const row of applied) {
    if (answerPersonTableOf({ kind: row.kind as ProposalKind, subjectKey: row.subjectKey }) !== change.table) continue;
    const after = parse(row.afterJson) as { answer?: { personId?: unknown } } | null;
    if (after?.answer?.personId !== change.from) continue;
    const afterJson = canonicalJson({ ...after, answer: { ...after.answer, personId: change.to } });
    await writer.service.update(syncProposals).set({ afterJson }).where(eq(syncProposals.id, row.id));
    changed += 1;
  }
  return changed;
}

const sameRef = (value: unknown, ref: SideRef) => canonicalJson(value) === canonicalJson(ref);

/**
 * Applied «Tā ir viena spēle» answers (`same_time`) that name side `from` now name `to`: the key and the sides of the
 * stored rows. `sourceIds` limits it to these connections ("Tā ir mūsu komanda" changes one championship only).
 * Returns how many rows changed. Inside the operation's write.
 */
export async function rewriteOneGameAnswers(
  writer: AuditWriter, change: { from: SideRef; to: SideRef; sourceIds?: readonly number[] },
): Promise<number> {
  const applied = await writer.tx.select().from(syncProposals)
    .where(and(eq(syncProposals.status, "applied"), eq(syncProposals.kind, "same_time"),
      change.sourceIds ? inArray(syncProposals.sourceId, [...change.sourceIds]) : undefined));
  let changed = 0;
  for (const row of applied) {
    const subjectKey = renameNewGameSide(row.subjectKey, change.from, change.to);
    if (subjectKey === null) continue;
    const after = parse(row.afterJson) as { observations?: { sides?: unknown[] }[] } | null;
    const observations = after?.observations?.map((observation) => (observation.sides
      ? { ...observation, sides: observation.sides.map((side) => (sameRef(side, change.from) ? change.to : side)) }
      : observation));
    const afterJson = after === null ? null : canonicalJson({ ...after, ...(observations ? { observations } : {}) });
    await writer.service.update(syncProposals).set({ subjectKey, afterJson }).where(eq(syncProposals.id, row.id));
    changed += 1;
  }
  return changed;
}
