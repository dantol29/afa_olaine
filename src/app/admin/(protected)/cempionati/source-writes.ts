import "server-only";

import { and, eq, ne } from "drizzle-orm";

import { entries, sourceLinks, sources, syncProposals } from "@/db/schema";
import { countCards } from "@/lib/admin-sync/cards";
import { readOpenProposals } from "@/lib/sync/proposals/answer";
import { AdminInputError, saveAsAdmin, type SaveResult } from "@/lib/admin-content-write";
import { requireDeletable } from "@/lib/admin-delete-blockers";
import { parseSourceInput, type SourceLinkValue } from "@/lib/admin-input/sources";
import { formatSince } from "@/lib/admin-sync/outcome";
import { readRunningSince } from "@/lib/sync/run/runs";
import type { AuditWriter } from "@/lib/write/audit-write";

// Saves of an entry's Avoti, kept apart from the Server Actions so tests can run them. A connection is a type
// (LFF, Viola) with the named links of that type and «Ielādēt automātiski» (read by the schedule; without it only by
// hand, from the check on screen). `is_enabled` has no switch and stays on. The type is chosen once: another stage or
// type is a new connection, so the history of the old one stays with it. Addresses may be corrected. A connection that
// has worked is referenced by games, runs, proposals and the journal for good: it is taken off the schedule, never
// deleted.

type AfterCommit = () => void | Promise<void>;

/** Makes the connection's links exactly `links`: changed addresses are updated, emptied optional links removed. */
async function writeLinks(writer: AuditWriter, sourceId: number, links: readonly SourceLinkValue[]): Promise<void> {
  const current = await writer.tx.select().from(sourceLinks).where(eq(sourceLinks.sourceId, sourceId));
  for (const row of current) {
    const wanted = links.find((link) => link.name === row.name);
    if (!wanted) await writer.remove(sourceLinks, { id: row.id });
    else await writer.update(sourceLinks, { id: row.id }, { url: wanted.url });
  }
  for (const link of links) {
    if (!current.some((row) => row.name === link.name)) await writer.insert(sourceLinks, { sourceId, ...link, createdAt: Date.now() });
  }
}

export async function createSource(entryId: number, formData: FormData, afterCommit: AfterCommit): Promise<SaveResult<{ id: number }>> {
  const parsed = parseSourceInput(formData, null);
  if (parsed.error !== undefined) return { error: parsed.error };
  return saveAsAdmin([], afterCommit, async (writer) => {
    const [entry] = await writer.tx.select({ id: entries.id }).from(entries).where(eq(entries.id, entryId));
    if (!entry) throw new AdminInputError("Pieteikums nav atrasts.");
    const { id } = await writer.insert(sources, { entryId, type: parsed.type, isEnabled: true, isScheduled: parsed.isScheduled, createdAt: Date.now() });
    await writeLinks(writer, id, parsed.links);
    return { id };
  });
}

/**
 * The links and «Ielādēt automātiski» of a connection; its type stays. Taken off the schedule, no run will confirm or
 * close its open questions and suggestions any more, so they are closed as outdated (the screen warns before). While a
 * run is going this is refused: that run would still write questions for the connection, which nothing would close. A
 * "read the protocol again" mark stays: it is the admin's own request, and a save by hand still does it. Returns how
 * many were closed.
 */
export async function saveSource(sourceId: number, formData: FormData, afterCommit: AfterCommit): Promise<SaveResult<{ id: number; closed: number }>> {
  return saveAsAdmin([], afterCommit, async (writer) => {
    const [source] = await writer.tx.select().from(sources).where(eq(sources.id, sourceId));
    if (!source) throw new AdminInputError("Avots nav atrasts.");
    const parsed = parseSourceInput(formData, source.type);
    if (parsed.error !== undefined) throw new AdminInputError(parsed.error);
    const unscheduled = source.isScheduled && !parsed.isScheduled;
    if (unscheduled) {
      const now = Date.now();
      const since = await readRunningSince(writer.tx, now);
      if (since !== null) {
        throw new AdminInputError(`Pašlaik notiek ielāde (kopš ${formatSince(since, now)}): «Ielādēt automātiski» varēs noņemt, kad tā beigsies.`);
      }
    }
    await writer.update(sources, { id: sourceId }, { isEnabled: true, isScheduled: parsed.isScheduled });
    await writeLinks(writer, sourceId, parsed.links);
    if (!unscheduled) return { id: sourceId, closed: 0 };
    // Counted before they close, the way the confirm window counted them.
    const closing = (await readOpenProposals(writer.tx, [sourceId])).filter((view) => view.kind !== "reread");
    await writer.service.update(syncProposals).set({ status: "outdated", resolvedAt: Date.now() })
      .where(and(eq(syncProposals.sourceId, sourceId), eq(syncProposals.status, "open"), ne(syncProposals.kind, "reread")));
    return { id: sourceId, closed: countCards(closing) };
  });
}

/** Deletes a connection that never worked (with its links). Already gone: nothing. */
export async function deleteSource(sourceId: number, afterCommit: AfterCommit): Promise<SaveResult<null>> {
  return saveAsAdmin([], afterCommit, async (writer) => {
    const [existing] = await writer.tx.select({ id: sources.id }).from(sources).where(eq(sources.id, sourceId));
    if (!existing) return null;
    await requireDeletable(writer, "source", sourceId);
    await writer.remove(sources, { id: sourceId });
    return null;
  });
}
