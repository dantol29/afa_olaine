import "server-only";

import { and, eq, inArray, ne } from "drizzle-orm";

import { championships, entries, entryAliases, entryTeams, sources, teams } from "@/db/schema";
import { requireUnreferenced } from "@/lib/admin-club-write";
import { AdminInputError, saveAsAdmin, type SaveResult } from "@/lib/admin-content-write";
import { deleteOwnerAlias, insertOwnerAlias, type ParsedAlias, sameAlias } from "@/lib/admin-directory-write";
import { parseAliasInput } from "@/lib/admin-input/aliases";
import { parseEntryInput, parseEntryMoveInput } from "@/lib/admin-input/championships";
import { entryHasGames } from "@/lib/admin-sports-data";
import { foldForSearch } from "@/lib/admin-suggestions";
import type { AuditWriter } from "@/lib/write/audit-write";
import type { Executor } from "@/lib/write/table-keys";

// Saves of an entry's card (Čempionāti → pieteikums → Pamati), kept apart from the Server Actions so tests can run
// them. Within one championship an entry's name, every name variant and every source number of one type belong to
// one entry: the sync recognises our side by them (LFF gives our club one number for all championships of a sport,
// so numbers are unique per championship, not in the whole database). Linked club teams may be of another sport than
// the championship: that is a warning on the card, not a refusal. An entry with games stays in its championship.

type AfterCommit = () => void | Promise<void>;

function sameEntryName(a: string, b: string): boolean {
  return foldForSearch(a) === foldForSearch(b);
}

async function requireEntry(executor: Executor, entryId: number) {
  const [entry] = await executor.select().from(entries).where(eq(entries.id, entryId));
  if (!entry) throw new AdminInputError("Pieteikums nav atrasts.");
  return entry;
}

/** What in `championshipId` already uses a name or a number: the other entries' names and variants. */
async function readChampionshipNames(executor: Executor, championshipId: number, exceptEntryId: number | null) {
  const others = await executor.select({ id: entries.id, name: entries.name }).from(entries)
    .where(and(eq(entries.championshipId, championshipId), exceptEntryId === null ? undefined : ne(entries.id, exceptEntryId)));
  const aliases = others.length === 0 ? [] : await executor.select().from(entryAliases).where(inArray(entryAliases.ownerId, others.map((entry) => entry.id)));
  return { others, aliases };
}

/** The other entry of the championship that already has this name (as name or variant) or number; null — free. */
async function entryUsing(executor: Executor, championshipId: number, alias: Pick<ParsedAlias, "kind" | "sourceType" | "value">, exceptEntryId: number | null) {
  const { others, aliases } = await readChampionshipNames(executor, championshipId, exceptEntryId);
  const owner = alias.kind === "name" ? others.find((entry) => sameEntryName(entry.name, alias.value)) : undefined;
  if (owner) return owner.name;
  const variant = aliases.find((row) => sameAlias(row, alias, sameEntryName));
  return variant ? others.find((entry) => entry.id === variant.ownerId)?.name ?? null : null;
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
  afterCommit: AfterCommit,
  { friendlyOnly = false }: { friendlyOnly?: boolean } = {},
): Promise<SaveResult<{ id: number; name: string }>> {
  const parsed = parseEntryInput(formData);
  if (parsed.error !== undefined) return { error: parsed.error };
  return saveAsAdmin([], afterCommit, async (writer) => {
    const [championship] = await writer.tx.select({ id: championships.id, isFriendly: championships.isFriendly }).from(championships)
      .where(eq(championships.id, championshipId));
    if (!championship) throw new AdminInputError("Čempionāts nav atrasts.");
    if (friendlyOnly && !championship.isFriendly) throw new AdminInputError("Pieteikumu no spēles formas var izveidot tikai draudzības spēļu čempionātā.");
    const taken = await entryUsing(writer.tx, championshipId, { kind: "name", sourceType: null, value: parsed.name }, null);
    if (taken) throw new AdminInputError(nameTakenMessage(taken));
    const { id } = await writer.insert(entries, { championshipId, name: parsed.name, createdAt: Date.now() });
    await writeTeamLinks(writer, id, parsed.teamIds);
    return { id, name: parsed.name };
  });
}

/** Makes the entry's linked teams exactly `teamIds`; each link added or removed is its own journal row. */
async function writeTeamLinks(writer: AuditWriter, entryId: number, teamIds: readonly number[]): Promise<void> {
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
export async function saveEntry(entryId: number, formData: FormData, afterCommit: AfterCommit): Promise<SaveResult<{ id: number }>> {
  const parsed = parseEntryInput(formData);
  if (parsed.error !== undefined) return { error: parsed.error };
  return saveAsAdmin([], afterCommit, async (writer) => {
    const entry = await requireEntry(writer.tx, entryId);
    const taken = await entryUsing(writer.tx, entry.championshipId, { kind: "name", sourceType: null, value: parsed.name }, entryId);
    if (taken) throw new AdminInputError(nameTakenMessage(taken));
    await writer.update(entries, { id: entryId }, { name: parsed.name });
    await writeTeamLinks(writer, entryId, parsed.teamIds);
    return { id: entryId };
  });
}

/**
 * "Pārcelt uz citu čempionātu": only for an entry without games (its games belong to the championship it played in).
 * The name and every variant must be free in the target championship.
 */
export async function moveEntry(entryId: number, formData: FormData, afterCommit: AfterCommit): Promise<SaveResult<{ id: number }>> {
  const parsed = parseEntryMoveInput(formData);
  if (parsed.error !== undefined) return { error: parsed.error };
  return saveAsAdmin([], afterCommit, async (writer) => {
    const entry = await requireEntry(writer.tx, entryId);
    if (entry.championshipId === parsed.championshipId) return { id: entryId };
    if (await entryHasGames(writer.tx, entryId)) {
      throw new AdminInputError("Pieteikumam ir spēles, tāpēc to pārcelt nevar. Citam čempionātam izveidojiet jaunu pieteikumu.");
    }
    const [target] = await writer.tx.select({ id: championships.id }).from(championships).where(eq(championships.id, parsed.championshipId));
    if (!target) throw new AdminInputError("Čempionāts nav atrasts.");
    const ownAliases = await writer.tx.select().from(entryAliases).where(eq(entryAliases.ownerId, entryId));
    for (const alias of [{ kind: "name" as const, sourceType: null, value: entry.name }, ...ownAliases]) {
      const taken = await entryUsing(writer.tx, target.id, alias, null);
      if (taken) throw new AdminInputError(`Mērķa čempionātā pieteikumam „${taken}” jau ir „${alias.value}”.`);
    }
    await writer.update(entries, { id: entryId }, { championshipId: target.id });
    return { id: entryId };
  });
}

/**
 * Deletes an entry without games whose connections never worked; its links, roster, variants and connections go
 * with it. A connection that ran is referenced by the journal for good, so such an entry is kept (its connection is
 * turned off instead).
 */
export async function deleteEntry(entryId: number, afterCommit: AfterCommit): Promise<SaveResult<{ championshipId: number } | null>> {
  return saveAsAdmin([], afterCommit, async (writer) => {
    const [existing] = await writer.tx.select().from(entries).where(eq(entries.id, entryId));
    if (!existing) return null;
    await requireUnreferenced(writer, entries, entryId, "Pieteikumu", "Pieteikumu ar spēlēm atstājiet vēsturei.");
    const sourceRows = await writer.tx.select({ id: sources.id }).from(sources).where(eq(sources.entryId, entryId));
    for (const source of sourceRows) {
      await requireUnreferenced(writer, sources, source.id, "Pieteikumu", "Tā avots jau ir strādājis — izslēdziet avotu, pieteikums paliek vēsturei.");
    }
    await writer.remove(entries, { id: entryId });
    return { championshipId: existing.championshipId };
  });
}

export async function addEntryAlias(entryId: number, formData: FormData, afterCommit: AfterCommit): Promise<SaveResult<{ id: number }>> {
  const parsed = parseAliasInput(formData);
  if (parsed.error !== undefined) return { error: parsed.error };
  return saveAsAdmin([], afterCommit, async (writer) => {
    const entry = await requireEntry(writer.tx, entryId);
    const taken = await entryUsing(writer.tx, entry.championshipId, parsed, entryId);
    if (taken) throw new AdminInputError(`Šajā čempionātā pieteikumam „${taken}” jau ir šāds variants.`);
    return insertOwnerAlias(writer, entryAliases, entryId, parsed, sameEntryName);
  });
}

export async function deleteEntryAlias(aliasId: number, afterCommit: AfterCommit): Promise<SaveResult<null>> {
  return saveAsAdmin([], afterCommit, async (writer) => {
    await deleteOwnerAlias(writer, entryAliases, aliasId);
    return null;
  });
}
