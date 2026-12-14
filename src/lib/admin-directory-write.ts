import "server-only";

import { eq } from "drizzle-orm";

import { entryAliases, opponentAliases, venueAliases } from "@/db/schema";
import { AdminInputError } from "@/lib/admin-content-write";
import type { parseAliasInput } from "@/lib/admin-input/aliases";
import { versionOf } from "@/lib/preview/version";
import type { AuditWriter } from "@/lib/write/audit-write";
import type { MergeMark } from "@/lib/write/merge-mark";

// What the directory screens (Vietas, Pretinieki) and an entry's card share when they write variants and merge
// records. Each owner has its own uniqueness of names and numbers (a venue's in the whole database, an opponent's
// within its sport, an entry's within its championship), so the caller checks other owners; here only the owner's
// own repeats are refused. A refusal is an AdminInputError: the write rolls back and the form shows the message.

type OwnerAliasTable = typeof venueAliases | typeof opponentAliases | typeof entryAliases;
export type ParsedAlias = Exclude<ReturnType<typeof parseAliasInput>, { error: string }>;
type AliasRow = OwnerAliasTable["$inferSelect"];

/** Names compare without case, diacritics and spacing; numbers exactly within their source type. */
export function sameAlias(a: Pick<AliasRow, "kind" | "sourceType" | "value">, b: Pick<AliasRow, "kind" | "sourceType" | "value">, sameName: (x: string, y: string) => boolean): boolean {
  if (a.kind !== b.kind || a.sourceType !== b.sourceType) return false;
  return a.kind === "name" ? sameName(a.value, b.value) : a.value === b.value;
}

/** Adds a variant after the caller's check of other owners; a repeat on the same owner is refused. */
export async function insertOwnerAlias(
  writer: AuditWriter,
  table: OwnerAliasTable,
  ownerId: number,
  alias: ParsedAlias,
  sameName: (x: string, y: string) => boolean,
): Promise<{ id: number }> {
  const own = await writer.tx.select().from(table).where(eq(table.ownerId, ownerId));
  if (own.some((row) => sameAlias(row, alias, sameName))) throw new AdminInputError("Šāds variants jau ir.");
  const { id } = await writer.insert(table, { ownerId, ...alias, createdAt: Date.now() });
  return { id };
}

/**
 * A rename keeps the old name as a name variant, so a source that still writes it finds the same record. Nothing is
 * added when the two names are one spelling (case, punctuation) or the variant is already there; a variant that is
 * now the name itself goes. The caller has checked that no other record has the new name.
 */
export async function keepOldNameAsAlias(
  writer: AuditWriter,
  table: OwnerAliasTable,
  ownerId: number,
  oldName: string,
  newName: string,
  sameName: (x: string, y: string) => boolean,
): Promise<void> {
  if (sameName(oldName, newName)) return;
  const own = await writer.tx.select().from(table).where(eq(table.ownerId, ownerId));
  for (const alias of own) {
    if (alias.kind === "name" && sameName(alias.value, newName)) await writer.remove(table, { id: alias.id });
  }
  const variant = { kind: "name", sourceType: null, value: oldName } as const;
  if (!own.some((row) => sameAlias(row, variant, sameName))) await writer.insert(table, { ownerId, ...variant, createdAt: Date.now() });
}

/** Deletes one variant of an owner; already gone — nothing. */
export async function deleteOwnerAlias(writer: AuditWriter, table: OwnerAliasTable, aliasId: number): Promise<void> {
  const [existing] = await writer.tx.select({ id: table.id }).from(table).where(eq(table.id, aliasId));
  if (existing) await writer.remove(table, { id: aliasId });
}

/**
 * Merging: the merged record's variants move to the one that stays (a variant it already has is dropped instead),
 * and the merged record's own name becomes a name variant, so a source writing it is recognised next time. `mark`:
 * the journal rows carry the merge mark (write/merge-mark.ts).
 */
export async function moveAliasesOnMerge(
  writer: AuditWriter,
  table: OwnerAliasTable,
  merged: { id: number; name: string },
  kept: { id: number; name: string },
  sameName: (x: string, y: string) => boolean,
  mark: MergeMark,
): Promise<void> {
  const keptAliases = await writer.tx.select().from(table).where(eq(table.ownerId, kept.id));
  const mergedAliases = await writer.tx.select().from(table).where(eq(table.ownerId, merged.id));
  for (const alias of mergedAliases) {
    const repeat = keptAliases.some((row) => sameAlias(row, alias, sameName)) || (alias.kind === "name" && sameName(alias.value, kept.name));
    if (repeat) {
      await writer.remove(table, { id: alias.id }, { mark });
    } else {
      await writer.update(table, { id: alias.id }, { ownerId: kept.id }, { mark });
      keptAliases.push({ ...alias, ownerId: kept.id });
    }
  }
  const mergedName = { kind: "name", sourceType: null, value: merged.name } as const;
  if (!sameName(merged.name, kept.name) && !keptAliases.some((row) => sameAlias(row, mergedName, sameName))) {
    await writer.insert(table, { ownerId: kept.id, ...mergedName, createdAt: Date.now() }, { mark });
  }
}

/** What "Apvienot ar…" will move, as the admin saw it: how many rows of each kind and a version of them. */
export type MergePlan = {
  games: number;
  events: number;
  aliases: number;
  /** Open questions of the sync that name the merged record: closed by the merge, asked again if they still stand. */
  proposals: number;
  /** Changes when any moved row, the merged name or the target changes; the merge refuses a different one. */
  version: string;
};

export function mergeVersion(parts: { mergedId: number; targetId: number; mergedName: string; gameIds: number[]; eventIds: number[]; aliasIds: number[] }): string {
  return versionOf([parts.mergedId, parts.targetId, parts.mergedName, [...parts.gameIds].sort(), [...parts.eventIds].sort(), [...parts.aliasIds].sort()]);
}

export const MERGE_STALE_MESSAGE = "Kopš pārbaudes dati mainījušies — pārbaudiet vēlreiz, kas tiks pārcelts.";
