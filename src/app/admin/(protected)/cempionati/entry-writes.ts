import "server-only";

import { eq, inArray } from "drizzle-orm";

import { championships, entries, entryAliases, entryTeams, seasons, teams } from "@/db/schema";
import { AdminInputError, saveAsAdmin, type SaveResult } from "@/lib/admin-content-write";
import { requireDeletable } from "@/lib/admin-delete-blockers";
import { deleteOwnerAlias, insertOwnerAlias } from "@/lib/admin-directory-write";
import { parseAliasInput } from "@/lib/admin-input/aliases";
import { parseEntryInput, parseEntryMoveInput } from "@/lib/admin-input/championships";
import { entryHasGames } from "@/lib/admin-sports-data";
import { keepMainChampionship } from "@/lib/home-championship-write";
import { entryUsingAlias, sameEntryName } from "@/lib/entry-alias-owners";
import type { AdminWrite, AuditWriter } from "@/lib/write/audit-write";
import type { Executor } from "@/lib/write/table-keys";

// Saves of an entry's card (Čempionāti → pieteikums → Pamati), kept apart from the Server Actions so tests can run
// them. Within one championship an entry's name, every name variant and every source number of one type belong to
// one entry: the sync recognises our side by them (LFF gives our club one number for all championships of a sport,
// so numbers are unique per championship, not in the whole database). Linked club teams may be of another sport than
// the championship: that is a warning on the card, not a refusal. An entry with games stays in its championship. Every
// write that adds, moves or removes an entry or its teams keeps the homepage's main championship (keepMainChampionship).

async function requireEntry(executor: Executor, entryId: number) {
  const [entry] = await executor.select().from(entries).where(eq(entries.id, entryId));
  if (!entry) throw new AdminInputError("Pieteikums nav atrasts.");
  return entry;
}

async function readChampionshipSport(executor: Executor, championshipId: number) {
  const [championship] = await executor.select({ id: championships.id, sportId: seasons.sportId })
    .from(championships).innerJoin(seasons, eq(seasons.id, championships.seasonId)).where(eq(championships.id, championshipId));
  return championship;
}

function nameTakenMessage(otherName: string): string {
  return `Šajā čempionātā jau ir pieteikums „${otherName}” ar šādu nosaukumu vai variantu.`;
}

/**
 * Creates an entry in the championship with its name and, when given, its linked teams; variants are set on its card.
 * `friendlyOnly` is for the game form, which creates an entry on the spot only in a friendly championship.
 */
export async function createEntry(
  championshipId: number,
  formData: FormData,
  by: AdminWrite,
  { friendlyOnly = false }: { friendlyOnly?: boolean } = {},
): Promise<SaveResult<{ id: number; name: string }>> {
  const parsed = parseEntryInput(formData);
  if (parsed.error !== undefined) return { error: parsed.error };
  return saveAsAdmin([], by, (writer) => keepMainChampionship(writer, async () => {
    const [championship] = await writer.tx.select({ id: championships.id, isFriendly: championships.isFriendly }).from(championships)
      .where(eq(championships.id, championshipId));
    if (!championship) throw new AdminInputError("Čempionāts nav atrasts.");
    if (friendlyOnly && !championship.isFriendly) throw new AdminInputError("Pieteikumu no spēles formas var izveidot tikai draudzības spēļu čempionātā.");
    const taken = await entryUsingAlias(writer.tx, championshipId, { kind: "name", sourceType: null, value: parsed.name }, null);
    if (taken) throw new AdminInputError(nameTakenMessage(taken));
    const { id } = await writer.insert(entries, { championshipId, name: parsed.name, createdAt: Date.now() });
    await writeTeamLinks(writer, id, parsed.teamIds);
    return { id, name: parsed.name };
  }));
}

/** Makes the entry's linked teams exactly `teamIds`; each link added or removed is its own journal row. */
export async function writeTeamLinks(writer: AuditWriter, entryId: number, teamIds: readonly number[]): Promise<void> {
  if (teamIds.length > 0) {
    const found = await writer.tx.select({ id: teams.id }).from(teams).where(inArray(teams.id, [...teamIds]));
    if (found.length !== teamIds.length) throw new AdminInputError("Komanda nav atrasta.");
  }
  const current = await writer.tx.select().from(entryTeams).where(eq(entryTeams.entryId, entryId));
  for (const link of current) {
    if (!teamIds.includes(link.teamId)) await writer.remove(entryTeams, { entryId, teamId: link.teamId });
  }
  for (const teamId of teamIds) {
    if (!current.some((link) => link.teamId === teamId)) await writer.insert(entryTeams, { entryId, teamId });
  }
}

/** Pamati: the name and the linked club teams. */
export async function saveEntry(entryId: number, formData: FormData, by: AdminWrite): Promise<SaveResult<{ id: number }>> {
  const parsed = parseEntryInput(formData);
  if (parsed.error !== undefined) return { error: parsed.error };
  return saveAsAdmin([], by, (writer) => keepMainChampionship(writer, async () => {
    const entry = await requireEntry(writer.tx, entryId);
    const taken = await entryUsingAlias(writer.tx, entry.championshipId, { kind: "name", sourceType: null, value: parsed.name }, entryId);
    if (taken) throw new AdminInputError(nameTakenMessage(taken));
    await writer.update(entries, { id: entryId }, { name: parsed.name });
    await writeTeamLinks(writer, entryId, parsed.teamIds);
    return { id: entryId };
  }));
}

/**
 * "Pārcelt uz citu čempionātu": only for an entry without games (its games belong to the championship it played in).
 * The name and every variant must be free in the target championship.
 */
export async function moveEntry(entryId: number, formData: FormData, by: AdminWrite): Promise<SaveResult<{ id: number }>> {
  const parsed = parseEntryMoveInput(formData);
  if (parsed.error !== undefined) return { error: parsed.error };
  return saveAsAdmin([], by, (writer) => keepMainChampionship(writer, async () => {
    const entry = await requireEntry(writer.tx, entryId);
    if (entry.championshipId === parsed.championshipId) return { id: entryId };
    if (await entryHasGames(writer.tx, entryId)) {
      throw new AdminInputError("Pieteikumam ir spēles, tāpēc to pārcelt nevar. Citam čempionātam izveidojiet jaunu pieteikumu.");
    }
    const target = await readChampionshipSport(writer.tx, parsed.championshipId);
    if (!target) throw new AdminInputError("Čempionāts nav atrasts.");
    if (target.sportId !== (await readChampionshipSport(writer.tx, entry.championshipId))?.sportId) {
      throw new AdminInputError("Mērķa čempionāts ir cita sporta veida.");
    }
    const ownAliases = await writer.tx.select().from(entryAliases).where(eq(entryAliases.ownerId, entryId));
    for (const alias of [{ kind: "name" as const, sourceType: null, value: entry.name }, ...ownAliases]) {
      const taken = await entryUsingAlias(writer.tx, target.id, alias, null);
      if (taken) throw new AdminInputError(`Mērķa čempionātā pieteikumam „${taken}” jau ir „${alias.value}”.`);
    }
    await writer.update(entries, { id: entryId }, { championshipId: target.id });
    return { id: entryId };
  }));
}

/**
 * Deletes an entry without games whose connections never worked; its links, roster, variants and connections go
 * with it. A connection that ran is referenced by the journal for good, so such an entry is kept (its connection is
 * turned off instead).
 */
export async function deleteEntry(entryId: number, by: AdminWrite): Promise<SaveResult<{ championshipId: number } | null>> {
  return saveAsAdmin([], by, (writer) => keepMainChampionship(writer, async () => {
    const [existing] = await writer.tx.select().from(entries).where(eq(entries.id, entryId));
    if (!existing) return null;
    await requireDeletable(writer, "entry", entryId);
    await writer.remove(entries, { id: entryId });
    return { championshipId: existing.championshipId };
  }));
}

export async function addEntryAlias(entryId: number, formData: FormData, by: AdminWrite): Promise<SaveResult<{ id: number }>> {
  const parsed = parseAliasInput(formData);
  if (parsed.error !== undefined) return { error: parsed.error };
  return saveAsAdmin([], by, async (writer) => {
    const entry = await requireEntry(writer.tx, entryId);
    const taken = await entryUsingAlias(writer.tx, entry.championshipId, parsed, entryId);
    if (taken) throw new AdminInputError(`Šajā čempionātā pieteikumam „${taken}” jau ir šāds variants.`);
    return insertOwnerAlias(writer, entryAliases, entryId, parsed, sameEntryName);
  });
}

export async function deleteEntryAlias(aliasId: number, by: AdminWrite): Promise<SaveResult<null>> {
  return saveAsAdmin([], by, async (writer) => {
    await deleteOwnerAlias(writer, entryAliases, aliasId);
    return null;
  });
}
