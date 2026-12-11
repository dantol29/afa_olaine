import "server-only";

import { and, eq, ne } from "drizzle-orm";

import { events, games, venueAliases, venues } from "@/db/schema";
import { AdminInputError, saveAsAdmin, type SaveResult } from "@/lib/admin-content-write";
import { requireDeletable } from "@/lib/admin-delete-blockers";
import {
  deleteOwnerAlias, insertOwnerAlias, keepOldNameAsAlias, MERGE_STALE_MESSAGE, mergeVersion, type MergePlan, moveAliasesOnMerge,
} from "@/lib/admin-directory-write";
import { parseAliasInput } from "@/lib/admin-input/aliases";
import { mergeMarkOf, removeMergedRecord } from "@/lib/admin-merge/merge-write";
import { countOpenRows, openProposalsReferring, outdateProposalsReferring } from "@/lib/admin-merge/proposals";
import { parseMergeInput, parseVenueInput } from "@/lib/admin-input/directory";
import { isSameVenue } from "@/lib/venue";
import type { AuditWriter } from "@/lib/write/audit-write";
import type { Executor } from "@/lib/write/table-keys";

// Saves of Vietas, kept apart from the Server Actions so tests can run them. A venue's name is unique in the whole
// database, and so is every spelling of it: two names that differ only in case, punctuation or spacing are one venue
// (src/lib/venue.ts), so the second is refused with a pointer to "Apvienot ar…". A venue number in a source belongs
// to one venue (the database has the same unique index).

type AfterCommit = () => void | Promise<void>;

/** Another venue already called `name` (by its name or a name variant); null — the name is free. */
async function venueNamedLike(executor: Executor, name: string, exceptVenueId: number | null): Promise<string | null> {
  const others = await executor.select({ id: venues.id, name: venues.name }).from(venues)
    .where(exceptVenueId === null ? undefined : ne(venues.id, exceptVenueId));
  const byName = others.find((venue) => isSameVenue(venue.name, name));
  if (byName) return byName.name;
  const variants = await executor.select({ ownerId: venueAliases.ownerId, value: venueAliases.value }).from(venueAliases)
    .where(eq(venueAliases.kind, "name"));
  const byVariant = variants.find((variant) => variant.ownerId !== exceptVenueId && isSameVenue(variant.value, name));
  return byVariant ? others.find((venue) => venue.id === byVariant.ownerId)?.name ?? null : null;
}

function takenMessage(otherName: string): string {
  return `Šāda vieta jau ir: „${otherName}”. Ja tā ir tā pati vieta, apvienojiet tās ar „Apvienot ar…”.`;
}

async function requireVenue(executor: Executor, venueId: number) {
  const [venue] = await executor.select().from(venues).where(eq(venues.id, venueId));
  if (!venue) throw new AdminInputError("Vieta nav atrasta.");
  return venue;
}

/** Creates the venue (venueId null) or saves its card. */
export async function saveVenue(venueId: number | null, formData: FormData, afterCommit: AfterCommit): Promise<SaveResult<{ id: number }>> {
  const parsed = parseVenueInput(formData);
  if (parsed.error !== undefined) return { error: parsed.error };
  return saveAsAdmin([], afterCommit, async (writer) => {
    const taken = await venueNamedLike(writer.tx, parsed.name, venueId);
    if (taken) throw new AdminInputError(takenMessage(taken));
    if (venueId === null) {
      const { id } = await writer.insert(venues, { ...parsed, createdAt: Date.now() });
      return { id };
    }
    const existing = await requireVenue(writer.tx, venueId);
    await writer.update(venues, { id: venueId }, parsed);
    await keepOldNameAsAlias(writer, venueAliases, venueId, existing.name, parsed.name, isSameVenue);
    return { id: venueId };
  });
}

/** Deletes a venue no game or event uses; such a venue is merged into another instead. Already gone: nothing. */
export async function deleteVenue(venueId: number, afterCommit: AfterCommit): Promise<SaveResult<null>> {
  return saveAsAdmin([], afterCommit, async (writer) => {
    const [existing] = await writer.tx.select({ id: venues.id }).from(venues).where(eq(venues.id, venueId));
    if (!existing) return null;
    await requireDeletable(writer, "venue", venueId);
    await writer.remove(venues, { id: venueId });
    return null;
  });
}

export async function addVenueAlias(venueId: number, formData: FormData, afterCommit: AfterCommit): Promise<SaveResult<{ id: number }>> {
  const parsed = parseAliasInput(formData);
  if (parsed.error !== undefined) return { error: parsed.error };
  return saveAsAdmin([], afterCommit, async (writer) => {
    await requireVenue(writer.tx, venueId);
    if (parsed.kind === "name") {
      const taken = await venueNamedLike(writer.tx, parsed.value, venueId);
      if (taken) throw new AdminInputError(takenMessage(taken));
    } else {
      const [same] = await writer.tx.select({ ownerId: venueAliases.ownerId }).from(venueAliases).where(and(
        eq(venueAliases.kind, "external_id"), eq(venueAliases.sourceType, parsed.sourceType), eq(venueAliases.value, parsed.value),
      ));
      if (same && same.ownerId !== venueId) throw new AdminInputError("Šis avota numurs jau piesaistīts citai vietai.");
    }
    return insertOwnerAlias(writer, venueAliases, venueId, parsed, isSameVenue);
  });
}

export async function deleteVenueAlias(aliasId: number, afterCommit: AfterCommit): Promise<SaveResult<null>> {
  return saveAsAdmin([], afterCommit, async (writer) => {
    await deleteOwnerAlias(writer, venueAliases, aliasId);
    return null;
  });
}

type VenueMergeRows = {
  merged: typeof venues.$inferSelect; target: typeof venues.$inferSelect; gameIds: number[]; eventIds: number[]; aliasIds: number[];
  proposalIds: number[];
  proposalRows: number;
};

async function readMergeRows(executor: Executor, venueId: number, targetId: number): Promise<VenueMergeRows> {
  if (venueId === targetId) throw new AdminInputError("Vietu nevar apvienot pašu ar sevi.");
  const merged = await requireVenue(executor, venueId);
  const target = await requireVenue(executor, targetId);
  const gameRows = await executor.select({ id: games.id }).from(games).where(eq(games.venueId, venueId));
  const eventRows = await executor.select({ id: events.id }).from(events).where(eq(events.venueId, venueId));
  const aliasRows = await executor.select({ id: venueAliases.id }).from(venueAliases).where(eq(venueAliases.ownerId, venueId));
  const proposalIds = await openProposalsReferring(executor, { table: "venues", id: venueId });
  return {
    merged, target, gameIds: gameRows.map((row) => row.id), eventIds: eventRows.map((row) => row.id), aliasIds: aliasRows.map((row) => row.id),
    proposalIds,
    proposalRows: await countOpenRows(executor, proposalIds),
  };
}

function planOf(rows: VenueMergeRows): MergePlan {
  return {
    games: rows.gameIds.length,
    events: rows.eventIds.length,
    aliases: rows.aliasIds.length,
    proposals: rows.proposalRows,
    version: mergeVersion({ mergedId: rows.merged.id, targetId: rows.target.id, mergedName: rows.merged.name, ...rows }),
  };
}

/** "Pārbaudīt": what merging `venueId` into `targetId` moves. Reads only. */
export async function planVenueMerge(venueId: number, targetId: number, executor: Executor): Promise<SaveResult<MergePlan>> {
  try {
    return { ok: planOf(await readMergeRows(executor, venueId, targetId)) };
  } catch (error) {
    if (error instanceof AdminInputError) return { error: error.message };
    throw error;
  }
}

/**
 * Every row is written with the merge mark: a game's venue moved here stays the sync's to change (or stays the
 * admin's, if the admin had set it), instead of turning into a manual value.
 */
async function moveVenueRows(writer: AuditWriter, rows: VenueMergeRows): Promise<void> {
  const mark = mergeMarkOf(rows.merged.id);
  for (const id of rows.gameIds) await writer.update(games, { id }, { venueId: rows.target.id }, { mark });
  for (const id of rows.eventIds) await writer.update(events, { id }, { venueId: rows.target.id }, { mark });
  await moveAliasesOnMerge(writer, venueAliases, rows.merged, rows.target, isSameVenue, mark);
}

/**
 * "Apvienot": moves the merged venue's games, events and variants to the target, closes the sync's open questions that
 * name the merged venue, then deletes it, in one write. Refused when anything to move changed since the admin's
 * "Pārbaudīt".
 */
export async function mergeVenue(venueId: number, formData: FormData, afterCommit: AfterCommit): Promise<SaveResult<{ targetId: number }>> {
  const parsed = parseMergeInput(formData);
  if (parsed.error !== undefined) return { error: parsed.error };
  return saveAsAdmin([], afterCommit, async (writer) => {
    const rows = await readMergeRows(writer.tx, venueId, parsed.targetId);
    if (planOf(rows).version !== parsed.version) throw new AdminInputError(MERGE_STALE_MESSAGE);
    await moveVenueRows(writer, rows);
    await outdateProposalsReferring(writer, { table: "venues", id: venueId }, Date.now());
    await removeMergedRecord(writer, "venues", venueId);
    return { targetId: parsed.targetId };
  });
}
