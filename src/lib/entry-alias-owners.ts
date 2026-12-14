import "server-only";

import { and, eq, inArray, ne } from "drizzle-orm";

import { entries, entryAliases } from "@/db/schema";
import { sameAlias } from "@/lib/admin-directory-write";
import { foldForSearch } from "@/lib/admin-suggestions";
import type { Executor } from "@/lib/write/table-keys";

// Who in a championship already uses a name or a source number of an entry. Within one championship a name (the
// entry's or a variant) and a source number of one type may belong to one entry only. The sync looks for our side among
// the entries of the connection's championship (match/sides.ts), so a number is checked there and nowhere else: the
// same number on an entry of another championship (last season's, with the same club number) is allowed. Names are
// compared as on the entry's card (case, diacritics, spacing); the sync compares them more loosely (`nameKey`). Shared
// by the entry's card, the sync's answers ("it is our entry", "which team is ours") and "Tā ir mūsu komanda".

export type EntryAlias = { kind: "name" | "external_id"; sourceType: string | null; value: string };

/** Entry names compare without case, diacritics and spacing. */
export function sameEntryName(a: string, b: string): boolean {
  return foldForSearch(a) === foldForSearch(b);
}

/**
 * The name of the other entry of `championshipId` that already has this name (as its name or a variant) or this
 * number; null — free. `exceptEntryId`: the entry the alias is for.
 */
export async function entryUsingAlias(executor: Executor, championshipId: number, alias: EntryAlias, exceptEntryId: number | null): Promise<string | null> {
  const others = await executor.select({ id: entries.id, name: entries.name }).from(entries)
    .where(and(eq(entries.championshipId, championshipId), exceptEntryId === null ? undefined : ne(entries.id, exceptEntryId)));
  if (others.length === 0) return null;
  const byName = alias.kind === "name" ? others.find((entry) => sameEntryName(entry.name, alias.value)) : undefined;
  if (byName) return byName.name;
  const aliases = await executor.select().from(entryAliases).where(inArray(entryAliases.ownerId, others.map((entry) => entry.id)));
  const variant = aliases.find((row) => sameAlias(row, alias, sameEntryName));
  return variant ? others.find((entry) => entry.id === variant.ownerId)?.name ?? null : null;
}
