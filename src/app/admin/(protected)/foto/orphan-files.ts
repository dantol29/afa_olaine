import "server-only";

import { type Dirent } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import path from "node:path";

import { db } from "@/db/client";
import { photos } from "@/db/schema";
import { saveAsAdmin, type SaveResult } from "@/lib/admin-content-write";
import { deleteUploadedPhoto, EXTENSION_BY_MIME_TYPE, uploadedFilePath, UPLOADS_ROOT } from "@/lib/uploads";
import type { AdminWrite } from "@/lib/write/audit-write";
import type { Executor } from "@/lib/write/table-keys";

import { isMentioned, mentionsOf, readUploadMentions } from "./photo-writes";

// Files under the uploads folder that the database does not know: no `photos` row and no stored text names them.

/** Only what the site itself writes; anything else in the folder is somebody's and is left alone. */
const OWN_EXTENSIONS = new Set(Object.values(EXTENSION_BY_MIME_TYPE));
/** An upload writes its file before its row, so a young file without one may still be on its way. */
export const MIN_ORPHAN_AGE_MS = 60 * 60 * 1000;

export type OrphanFile = {
  /** Relative to the uploads folder, with "/": "news/<name>.jpg". */
  path: string;
  size: number;
  modifiedAt: number;
};

/** Every image of ours in the folder. A link is neither a file nor a folder here, so none is followed. */
async function listImages(folder: string): Promise<string[]> {
  let entries: Dirent[];
  try {
    entries = await readdir(folder, { withFileTypes: true });
  } catch (error) {
    // No uploads folder yet, or a subfolder removed meanwhile.
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  const found: string[] = [];
  for (const entry of entries) {
    const full = path.join(folder, entry.name);
    if (entry.isDirectory()) found.push(...await listImages(full));
    else if (entry.isFile() && OWN_EXTENSIONS.has(path.extname(entry.name))) found.push(full);
  }
  return found;
}

/** Newest first. */
export async function findOrphanFiles(executor: Executor = db, now: number = Date.now()): Promise<OrphanFile[]> {
  const files = await listImages(UPLOADS_ROOT);
  if (files.length === 0) return [];

  const rows = await executor.select({ url: photos.url }).from(photos);
  const recorded = new Set(rows.map(({ url }) => uploadedFilePath(url)));
  // A photo's own address counts too: one with "…?v=2" or a full https://… form does not resolve to its file above.
  const mentions = [...mentionsOf(rows.map(({ url }) => url)), ...await readUploadMentions(executor)];

  const orphans: OrphanFile[] = [];
  for (const file of files) {
    if (recorded.has(file)) continue;
    const relative = path.relative(UPLOADS_ROOT, file).split(path.sep).join("/");
    const address = `/uploads/${relative}`;
    if (isMentioned(mentions, address)) continue;
    const found = await stat(file).catch(() => null);
    if (!found || now - found.mtimeMs < MIN_ORPHAN_AGE_MS) continue;
    orphans.push({ path: relative, size: found.size, modifiedAt: found.mtimeMs });
  }
  return orphans.sort((a, b) => b.modifiedAt - a.modifiedAt || a.path.localeCompare(b.path));
}

export type DeletedFiles = {
  deleted: number;
  /** Selected, but no longer an unused file: used meanwhile or gone. */
  kept: number;
  failed: number;
};

/**
 * Deletes the selected files that are still orphans. The request's names are only compared with what the folder holds
 * now, never turned into a path themselves. It runs in the writes' queue, so no save can start using a file between
 * the check and the deletion. No row changes, so the journal gets none.
 */
export async function deleteOrphanFiles(paths: readonly string[], by: AdminWrite): Promise<SaveResult<DeletedFiles>> {
  const selected = new Set(Array.isArray(paths) ? paths.filter((value) => typeof value === "string" && value) : []);
  if (selected.size === 0) return { error: "Nav atlasīts neviens fails." };

  return saveAsAdmin([], by, async (writer) => {
    const orphans = (await findOrphanFiles(writer.tx)).filter((file) => selected.has(file.path));
    let failed = 0;
    for (const file of orphans) {
      await deleteUploadedPhoto(`/uploads/${file.path}`).catch((error) => {
        console.error("Could not delete an unused file", error);
        failed += 1;
      });
    }
    return { deleted: orphans.length - failed, kept: selected.size - orphans.length, failed };
  });
}
