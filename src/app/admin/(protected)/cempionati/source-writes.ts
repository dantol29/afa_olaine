import "server-only";

import { eq } from "drizzle-orm";

import { entries, sourceLinks, sources } from "@/db/schema";
import { requireUnreferenced } from "@/lib/admin-club-write";
import { AdminInputError, saveAsAdmin, type SaveResult } from "@/lib/admin-content-write";
import { parseSourceInput, type SourceLinkValue } from "@/lib/admin-input/sources";
import type { AuditWriter } from "@/lib/write/audit-write";

// Saves of an entry's Avoti, kept apart from the Server Actions so tests can run them. A connection is a type
// (LFF, Viola) with the named links of that type and an "ieslēgts" switch. The type is chosen once: another stage or
// type is a new connection, so the history of the old one stays with it. Addresses may be corrected. A connection that
// has worked is referenced by games, runs, proposals and the journal for good: it is turned off, never deleted.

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
    const { id } = await writer.insert(sources, { entryId, type: parsed.type, isEnabled: parsed.isEnabled, createdAt: Date.now() });
    await writeLinks(writer, id, parsed.links);
    return { id };
  });
}

/** The links and "ieslēgts" of a connection; its type stays. */
export async function saveSource(sourceId: number, formData: FormData, afterCommit: AfterCommit): Promise<SaveResult<{ id: number }>> {
  return saveAsAdmin([], afterCommit, async (writer) => {
    const [source] = await writer.tx.select().from(sources).where(eq(sources.id, sourceId));
    if (!source) throw new AdminInputError("Avots nav atrasts.");
    const parsed = parseSourceInput(formData, source.type);
    if (parsed.error !== undefined) throw new AdminInputError(parsed.error);
    await writer.update(sources, { id: sourceId }, { isEnabled: parsed.isEnabled });
    await writeLinks(writer, sourceId, parsed.links);
    return { id: sourceId };
  });
}

/** Deletes a connection that never worked (with its links). Already gone: nothing. */
export async function deleteSource(sourceId: number, afterCommit: AfterCommit): Promise<SaveResult<null>> {
  return saveAsAdmin([], afterCommit, async (writer) => {
    const [existing] = await writer.tx.select({ id: sources.id }).from(sources).where(eq(sources.id, sourceId));
    if (!existing) return null;
    await requireUnreferenced(writer, sources, sourceId, "Avotu", "Avots jau ir strādājis — izslēdziet to, vēsture paliek.");
    await writer.remove(sources, { id: sourceId });
    return null;
  });
}
