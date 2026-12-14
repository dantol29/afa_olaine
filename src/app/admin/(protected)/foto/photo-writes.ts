import "server-only";

import { lstat, realpath } from "node:fs/promises";
import path from "node:path";

import { and, desc, eq, inArray, is, notExists, sql } from "drizzle-orm";
import { getTableConfig, type SQLiteColumn, SQLiteTable } from "drizzle-orm/sqlite-core";

import { db } from "@/db/client";
import * as schema from "@/db/schema";
import { auditLog, photos } from "@/db/schema";
import { saveAsAdmin, type SaveResult } from "@/lib/admin-content-write";
import { deleteUploadedPhoto, uploadedFilePath, UPLOADS_ROOT } from "@/lib/uploads";
import type { AdminWrite } from "@/lib/write/audit-write";
import { enqueueWrite } from "@/lib/write/write-queue";
import { isServiceTable } from "@/lib/write/service-write";
import type { Executor } from "@/lib/write/table-keys";

// Neizmantotie foto: the `photos` rows nothing refers to, and the one place where the owner removes them together
// with their files. Kept apart from the Server Action so tests can run it.
//
// "Used" is read off the schema, never from a list written here: a new reference or a new text field counts by itself.

const TABLES = (Object.values(schema) as unknown[]).filter((value): value is SQLiteTable => is(value, SQLiteTable));

/** Every foreign key that points at `photos`. */
export const PHOTO_REFERENCES: { table: SQLiteTable; column: SQLiteColumn }[] = TABLES.flatMap((table) =>
  getTableConfig(table).foreignKeys.flatMap((foreignKey) => {
    const reference = foreignKey.reference();
    return reference.foreignTable === photos ? [{ table, column: reference.columns[0] as SQLiteColumn }] : [];
  }));

/**
 * The text columns that may mention a file's address: rich text keeps local links (`<a href="/uploads/…">`), and
 * buttons and settings hold addresses. The journal and the service tables are left out: they only remember the past.
 */
export const TEXT_SOURCES = TABLES
  .filter((table) => table !== photos && table !== auditLog && !isServiceTable(table))
  .map((table) => ({ table, columns: getTableConfig(table).columns.filter((column) => column.getSQLType() === "text") }))
  .filter(({ columns }) => columns.length > 0);

/** Every stored text value that could name an uploaded file, read once per column; see mentionsOf. */
export async function readUploadMentions(executor: Executor): Promise<string[]> {
  const mentions: string[] = [];
  for (const { table, columns } of TEXT_SOURCES) {
    for (const column of columns) {
      // `instr` and not LIKE, so nothing in the needle is a wildcard. The bare word: the slashes around it may be
      // written as %2F or "\\".
      const found = await executor.select({ value: sql<string>`${column}` }).from(table).where(sql`instr(lower(${column}), 'uploads') > 0`);
      mentions.push(...found.map(({ value }) => value));
    }
  }
  return mentionsOf(mentions);
}

/** Run by run, so a malformed sequence never throws and stays as written while the rest is still decoded. */
function decodePercent(text: string): string {
  return text.replace(/(?:%[0-9a-f]{2})+/gi, (run) => {
    try {
      return decodeURIComponent(run);
    } catch {
      return run;
    }
  });
}

const UPLOADS_PREFIX = "/uploads/";
/** Where one address ends and another may begin inside a stored text. */
const BETWEEN_ADDRESSES = /[\s"'<>`?#&=]+/;

/** One spelling for an address: percent-decoded, "/" for "\", no "." or ".." segments or doubled slashes. */
function canonicalAddress(address: string): string {
  return path.posix.normalize(`/${decodePercent(address).replaceAll("\\", "/")}`);
}

/**
 * What the texts may name: each text as stored, percent-decoded where that differs, and every address in it that leads
 * into the uploads folder, in its one spelling. Built once, not for every address looked up.
 */
export function mentionsOf(texts: readonly string[]): string[] {
  return texts.flatMap((text) => {
    const decoded = decodePercent(text);
    const addresses = text.split(BETWEEN_ADDRESSES).map(canonicalAddress).filter((address) => address.includes(UPLOADS_PREFIX));
    return [...new Set([text, decoded, ...addresses])];
  });
}

/**
 * Whether a text names the address of an uploaded file, however either of them is written. It is looked for inside the
 * text, so a scheme and host before it or a query and fragment after it change nothing; in doubt it is a use.
 */
export function isMentioned(mentions: readonly string[], address: string): boolean {
  const canonical = canonicalAddress(address.split(/[?#]/)[0]);
  const spellings = [address, encodeURI(address), ...(canonical.startsWith(UPLOADS_PREFIX) ? [canonical] : [])];
  return mentions.some((text) => spellings.some((spelling) => text.includes(spelling)));
}

/** Newest first; `ids` limits the check to these records. */
export async function findUnusedPhotos(executor: Executor = db, ids?: readonly number[]) {
  const unreferenced = PHOTO_REFERENCES.map(({ table, column }) =>
    notExists(executor.select({ found: sql`1` }).from(table).where(eq(column, photos.id))));
  const free = await executor.select({ id: photos.id, url: photos.url, createdAt: photos.createdAt }).from(photos)
    .where(and(ids && inArray(photos.id, [...ids]), ...unreferenced))
    .orderBy(desc(photos.createdAt), desc(photos.id));
  // Only an uploaded file is lost with its record: a link to an external picture or a site file does not need it.
  const mentions = await readUploadMentions(executor);
  return free.filter(({ url }) => !url.startsWith("/uploads/") || !isMentioned(mentions, url));
}

export type DeletedPhotos = {
  deleted: number;
  /** Selected, but used since the page was read: left as they are. */
  inUse: number;
  /** Selected, but removed already. */
  gone: number;
  /** Records removed whose file the server refused to delete. */
  filesLeft: number;
};

/**
 * Removes the selected records that are still unused, in one journaled transaction, and only after it is committed
 * their files under the uploads folder. An external address loses its record only.
 */
export async function deleteUnusedPhotos(ids: readonly number[], by: AdminWrite): Promise<SaveResult<DeletedPhotos>> {
  // The arguments of a Server Action are whatever the request says they are.
  const selected = new Set(Array.isArray(ids) ? ids.filter((id) => Number.isSafeInteger(id) && id > 0) : []);
  if (selected.size === 0) return { error: "Nav atlasīts neviens foto." };

  const result = await saveAsAdmin([], by, async (writer) => {
    const existing = (await writer.tx.select({ id: photos.id }).from(photos)).filter(({ id }) => selected.has(id));
    const unused = await findUnusedPhotos(writer.tx, [...selected]);
    for (const { id } of unused) await writer.remove(photos, { id });
    return { urls: unused.map(({ url }) => url), inUse: existing.length - unused.length, gone: selected.size - existing.length };
  });
  if ("error" in result) return result;

  const { urls, inUse, gone } = result.ok;
  // A turn in the writes' queue of its own, after the commit: a save that started using a file meanwhile is seen, and
  // none can start between the check and the deletion.
  return { ok: { deleted: urls.length, inUse, gone, filesLeft: await enqueueWrite(db, () => deleteFiles(urls)) } };
}

/** The files of removed records; returns how many could not be deleted. A failure is not undone: the record is gone. */
async function deleteFiles(urls: readonly string[]): Promise<number> {
  // Two addresses can name one file, so a file that another record or a stored text still names stays.
  const recorded = (await db.select({ url: photos.url }).from(photos)).map(({ url }) => url);
  const opened = new Set(recorded.map(uploadedFilePath));
  const mentions = [...mentionsOf(recorded), ...await readUploadMentions(db)];
  let failed = 0;
  for (const url of urls) {
    const file = uploadedFilePath(url);
    if (!file || opened.has(file)) continue;
    const address = `/uploads/${path.relative(UPLOADS_ROOT, file).split(path.sep).join("/")}`;
    if (isMentioned(mentions, address) || !await isFileInUploads(file)) continue;
    await deleteUploadedPhoto(url).catch((error) => {
      console.error("Could not delete the file of a removed photo", error);
      failed += 1;
    });
  }
  return failed;
}

/** A real file whose folder, links resolved, is still under the uploads folder: a linked folder is never followed out. */
async function isFileInUploads(file: string): Promise<boolean> {
  try {
    const [root, folder, found] = await Promise.all([realpath(UPLOADS_ROOT), realpath(path.dirname(file)), lstat(file)]);
    return found.isFile() && (folder === root || folder.startsWith(root + path.sep));
  } catch {
    return false;
  }
}
