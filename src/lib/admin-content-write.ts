import "server-only";

import { asc, eq } from "drizzle-orm";
import type { SQLiteColumn } from "drizzle-orm/sqlite-core";
import { disableTypes, imageSize } from "image-size";

import { articlePhotos, clubPagePhotos, eventPhotos, photos } from "@/db/schema";
import { checkGalleryRows, GALLERY_FILES_FIELD, GALLERY_LIST_FIELD, type GalleryList, parseGalleryList } from "@/lib/gallery-list";
import { deleteUploadedPhoto, EXTENSION_BY_MIME_TYPE, saveUploadedPhoto } from "@/lib/uploads";
import { type AdminWrite, type AuditWriter, withWrite } from "@/lib/write/audit-write";

// What the content screens of the admin (news, events, club pages, partners, settings) share when they save:
// uploaded files become `photos` rows, galleries are rows pointing at them, and every change goes through the write
// layer as the admin, so it is journaled.
//
// Files are never deleted by a save or a delete (plan §7, required change 7): unlinking a photo or deleting its owner
// leaves both the file and its `photos` row, which another record may still use. Saves delete only this request's own
// new files when the save does not happen (discardUploads). What nothing uses any more the owner removes on
// Neizmantotie foto (app/admin/(protected)/foto).

// Only jpg/png/webp uploads are accepted (EXTENSION_BY_MIME_TYPE), so every other decoder of image-size is off: the
// declared type is client-supplied, and image-size up to 2.0.2 had infinite loops in its ICNS/JXL/HEIF decoders
// (GHSA-w3rx-r6r6-pgpr, GHSA-5p2g-fcmc-qvqq). This is a deny-list: a decoder added by a newer image-size (2.3.0 added
// jxr) is on until it is listed here, so check the package's types folder when updating it.
disableTypes(["bmp", "cur", "dds", "gif", "heif", "icns", "ico", "j2c", "jp2", "jxl", "jxl-stream", "jxr", "ktx", "pnm", "psd", "svg", "tga", "tiff"]);

export type UploadFolder = Parameters<typeof saveUploadedPhoto>[1];

/** A file stored for this request, with its pixel size for the `photos` row. */
export type StoredUpload = { url: string; width: number; height: number };

/** A refusal the admin can act on, shown in the form; the save is rolled back. */
export class AdminInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AdminInputError";
  }
}

/** The refusal of a table tab's save: errors by row key, and nothing of the tab is written. */
export class BatchRefusedError extends AdminInputError {
  constructor(readonly rowErrors: Record<string, string>, message: string) {
    super(message);
    this.name = "BatchRefusedError";
  }
}

export type SaveResult<T> = { ok: T } | { error: string; rowErrors?: Record<string, string> };

/** The non-empty files of one file input. */
export function uploadedFiles(formData: FormData, name: string): File[] {
  return formData.getAll(name).filter((entry): entry is File => entry instanceof File && entry.size > 0);
}

async function measureImage(file: File): Promise<{ width: number; height: number }> {
  if (!EXTENSION_BY_MIME_TYPE[file.type]) throw new AdminInputError("Attēlam jābūt JPEG, PNG vai WebP formātā.");
  let size: { width?: number; height?: number };
  try {
    size = imageSize(new Uint8Array(await file.arrayBuffer()));
  } catch {
    size = {};
  }
  if (!size.width || !size.height) throw new AdminInputError("Neizdevās nolasīt attēla izmērus.");
  return { width: size.width, height: size.height };
}

/** Deletes the files stored for a save that did not happen. The only file deletion of a save (plan §7, required change 7). */
export async function discardUploads(uploads: readonly StoredUpload[]): Promise<void> {
  for (const upload of uploads) {
    await deleteUploadedPhoto(upload.url).catch((error) => console.error("Could not remove an unused upload", error));
  }
}

/** Stores the files under /uploads/<folder>; if one is refused, the ones already stored are removed again. */
export async function storeUploads(files: readonly File[], folder: UploadFolder): Promise<StoredUpload[]> {
  const stored: StoredUpload[] = [];
  try {
    for (const file of files) {
      const size = await measureImage(file);
      stored.push({ url: await saveUploadedPhoto(file, folder), ...size });
    }
    return stored;
  } catch (error) {
    await discardUploads(stored);
    throw error instanceof AdminInputError ? error : new AdminInputError((error as Error).message);
  }
}

/** The `photos` row of a stored file: the existing one for its address, or a new one. */
export async function photoIdFor(writer: AuditWriter, upload: StoredUpload): Promise<number> {
  const [existing] = await writer.tx.select({ id: photos.id }).from(photos).where(eq(photos.url, upload.url)).limit(1);
  if (existing) return existing.id;
  const row = await writer.insert(photos, { url: upload.url, width: upload.width, height: upload.height, createdAt: Date.now() });
  return row.id;
}

/**
 * Runs `work` in one write of the person `by.userId` (journaled; `by.afterCommit` resets the public pages once it is committed). When it
 * fails, the files stored for it are removed, since nothing points at them; an AdminInputError becomes the form's
 * message, any other error goes on.
 */
export async function saveAsAdmin<T>(
  uploads: readonly StoredUpload[],
  by: AdminWrite,
  work: (writer: AuditWriter) => Promise<T>,
): Promise<SaveResult<T>> {
  try {
    return { ok: await withWrite({ actor: "admin", ...by }, work) };
  } catch (error) {
    await discardUploads(uploads);
    if (error instanceof BatchRefusedError) return { error: error.message, rowErrors: error.rowErrors };
    if (error instanceof AdminInputError) return { error: error.message };
    throw error;
  }
}

// ---------------------------------------------------------------------------
// Galleries of articles, events and club pages: rows (photo, position, alt, caption) of one owner.
// ---------------------------------------------------------------------------

type GalleryTable = typeof articlePhotos | typeof eventPhotos | typeof clubPagePhotos;
export type GalleryOwner =
  | { table: typeof articlePhotos; ownerId: number }
  | { table: typeof eventPhotos; ownerId: number }
  | { table: typeof clubPagePhotos; ownerId: number };

export type GalleryRow = { id: number; photoId: number; url: string; position: number; alt: string | null; caption: string | null };
/**
 * One photo of the gallery as it should be after the save, in order. `rowId` names the saved row it is (news and
 * events: one photo may be in a gallery twice, each row with its own alt and caption); null makes a new row. Without
 * it a saved row of the same photo is taken (club pages).
 */
export type GalleryItem = { rowId?: number | null; photoId: number; alt: string | null; caption: string | null };

function ownerColumn(owner: GalleryOwner): SQLiteColumn {
  if (owner.table === articlePhotos) return articlePhotos.articleId;
  if (owner.table === eventPhotos) return eventPhotos.eventId;
  return clubPagePhotos.clubPageId;
}

function ownerValues(owner: GalleryOwner) {
  if (owner.table === articlePhotos) return { articleId: owner.ownerId };
  if (owner.table === eventPhotos) return { eventId: owner.ownerId };
  return { clubPageId: owner.ownerId };
}

/** The owner's gallery rows in their saved order, read inside the write. */
export async function readGallery(writer: AuditWriter, owner: GalleryOwner): Promise<GalleryRow[]> {
  const table: GalleryTable = owner.table;
  return writer.tx
    .select({ id: table.id, photoId: table.photoId, url: photos.url, position: table.position, alt: table.alt, caption: table.caption })
    .from(table)
    .innerJoin(photos, eq(photos.id, table.photoId))
    .where(eq(ownerColumn(owner), owner.ownerId))
    .orderBy(asc(table.position), asc(table.id));
}

/**
 * Makes the owner's gallery exactly `items`, in order. A row whose photo stays is kept (only a changed position, alt
 * or caption is written, so an unchanged save adds nothing to the journal); a dropped row is removed, a new photo
 * gets a new row. The photos themselves are never touched.
 */
export async function writeGallery(writer: AuditWriter, owner: GalleryOwner, items: readonly GalleryItem[]): Promise<void> {
  const current = await readGallery(writer, owner);
  const kept = new Set<number>();
  for (const [position, item] of items.entries()) {
    const row = item.rowId === undefined
      ? current.find((candidate) => candidate.photoId === item.photoId && !kept.has(candidate.id))
      : current.find((candidate) => candidate.id === item.rowId && !kept.has(candidate.id));
    // The saves check the rows first (checkGalleryRows); a row that is not there now is a bug, not a new row.
    if (!row && item.rowId) throw new Error(`Gallery row ${item.rowId} is not the owner's`);
    if (row) {
      kept.add(row.id);
      await writer.update(owner.table, { id: row.id }, { position, alt: item.alt, caption: item.caption });
    } else {
      // The three gallery tables differ only in the owner column, set by ownerValues.
      await writer.insert(owner.table, { ...ownerValues(owner), photoId: item.photoId, position, alt: item.alt, caption: item.caption, createdAt: Date.now() } as never);
    }
  }
  for (const row of current) if (!kept.has(row.id)) await writer.remove(owner.table, { id: row.id });
}

/** The gallery list of a news or event form (lib/gallery-list.ts) and its new files, in the list's order. */
export function galleryFormInput(formData: FormData): { list: GalleryList; files: File[] } | { error: string } {
  const files = uploadedFiles(formData, GALLERY_FILES_FIELD);
  const list = parseGalleryList(formData.get(GALLERY_LIST_FIELD), files.length);
  return "error" in list ? list : { list, files };
}

/**
 * Makes the owner's gallery the form's list. Refused when the rows are not those the form opened with (saved meanwhile
 * in another tab) or one is not the owner's; saved rows keep their alt, `uploads` are the list's new files in order.
 */
export async function writeGalleryList(writer: AuditWriter, owner: GalleryOwner, list: GalleryList, uploads: readonly StoredUpload[]): Promise<void> {
  const current = await readGallery(writer, owner);
  const problem = checkGalleryRows(list, current.map((row) => row.id));
  if (problem) throw new AdminInputError(problem);
  const items: GalleryItem[] = [];
  for (const entry of list.items) {
    if (entry.kind === "row") {
      const row = current.find((candidate) => candidate.id === entry.rowId)!;
      items.push({ rowId: row.id, photoId: row.photoId, alt: row.alt, caption: entry.caption });
    } else {
      items.push({ rowId: null, photoId: await photoIdFor(writer, uploads[entry.fileIndex]), alt: null, caption: entry.caption });
    }
  }
  await writeGallery(writer, owner, items);
}
