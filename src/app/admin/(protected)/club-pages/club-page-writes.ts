import "server-only";

import { asc, eq } from "drizzle-orm";

import { db } from "@/db/client";
import { clubPageActions, clubPagePhotos, clubPages } from "@/db/schema";
import {
  AdminInputError, photoIdFor, readGallery, saveAsAdmin, storeUploads, uploadedFiles, writeGallery, type GalleryItem,
  type SaveResult, type StoredUpload,
} from "@/lib/admin-content-write";
import { parseMediaInput, parsePageInput } from "@/lib/admin-input/club-pages";
import { type OrderCircle, saveListOrder } from "@/lib/admin-list-order";
import { isClubPageSlugTaken } from "@/lib/admin-slugs";
import type { ClubPageMedia, PageAction } from "@/lib/club-page-media";
import { loadClubPageGallery } from "@/lib/gallery-server";
import type { AdminWrite, AuditWriter } from "@/lib/write/audit-write";
import type { Executor } from "@/lib/write/table-keys";

// Saves of the club pages screen, kept apart from the Server Actions so tests can run them. A page's layout, photos
// (with alt and caption) and buttons are rows of their own; the form keeps editing them as one "media" block, as before.
// A removed photo only loses its gallery row; the photo and its file stay (plan §7, required change 7).

const UPLOAD_FOLDER = "club-pages";

/** A page's layout, photos and buttons in their saved order, drafts included, in the shape the form edits. */
export async function loadClubPageMedia(pageId: number, layout: ClubPageMedia["layout"]): Promise<ClubPageMedia> {
  const [photos, actions] = await Promise.all([
    loadClubPageGallery(pageId),
    db.select({ label: clubPageActions.label, href: clubPageActions.href, style: clubPageActions.style, newTab: clubPageActions.newTab })
      .from(clubPageActions)
      .where(eq(clubPageActions.clubPageId, pageId))
      .orderBy(asc(clubPageActions.position), asc(clubPageActions.id)),
  ]);
  return { layout, photos, actions };
}

/** The buttons become exactly `actions`, row by position: an unchanged button is not rewritten (nothing journaled). */
async function writeActions(writer: AuditWriter, clubPageId: number, actions: readonly PageAction[]) {
  const current = await writer.tx.select({ id: clubPageActions.id })
    .from(clubPageActions)
    .where(eq(clubPageActions.clubPageId, clubPageId))
    .orderBy(asc(clubPageActions.position), asc(clubPageActions.id));
  for (const [position, action] of actions.entries()) {
    const row = current[position];
    if (row) await writer.update(clubPageActions, { id: row.id }, { ...action, position });
    else await writer.insert(clubPageActions, { clubPageId, ...action, position, createdAt: Date.now() });
  }
  for (const row of current.slice(actions.length)) await writer.remove(clubPageActions, { id: row.id });
}

/** Creates the page (pageId null), last in the menu, or saves its edit; the arrows of Kluba lapas set the order. Slugs
 *  are chosen by the admin, so a taken one is refused. */
export async function saveClubPage(pageId: number | null, formData: FormData, by: AdminWrite): Promise<SaveResult<{ id: number }>> {
  const parsed = parsePageInput(formData);
  if (parsed.error !== undefined) return { error: parsed.error };

  let currentMedia: ClubPageMedia = { layout: "gallery", photos: [], actions: [] };
  if (pageId !== null) {
    const [existing] = await db.select({ layout: clubPages.layout }).from(clubPages).where(eq(clubPages.id, pageId));
    if (!existing) return { error: "Lapa nav atrasta." };
    currentMedia = await loadClubPageMedia(pageId, existing.layout);
  }
  const files = uploadedFiles(formData, "images");
  const media = parseMediaInput(formData, currentMedia, files);
  if (media.error !== undefined) return { error: media.error };

  let uploads: StoredUpload[];
  try {
    uploads = await storeUploads(files, UPLOAD_FOLDER);
  } catch (error) {
    return { error: (error as Error).message };
  }

  return saveAsAdmin(uploads, by, async (writer) => {
    if (await isClubPageSlugTaken(parsed.slug, pageId ?? undefined, writer.tx)) {
      throw new AdminInputError(`Saite "${parsed.slug}" jau tiek izmantota.`);
    }
    const now = Date.now();
    let id: number;
    if (pageId === null) {
      const places = (await writer.tx.select({ displayOrder: clubPages.displayOrder }).from(clubPages)).map((row) => row.displayOrder);
      const displayOrder = places.length === 0 ? 0 : Math.max(...places) + 1;
      ({ id } = await writer.insert(clubPages, { ...parsed, displayOrder, layout: media.layout, createdAt: now, updatedAt: now }));
    } else {
      ({ id } = await writer.update(clubPages, { id: pageId }, { ...parsed, layout: media.layout, updatedAt: now }));
    }

    // Kept photos are found by their address, as the form names them; one removed meanwhile in another tab is skipped.
    const rowsBySrc = new Map((await readGallery(writer, { table: clubPagePhotos, ownerId: id })).map((row) => [row.url, row]));
    const items: GalleryItem[] = [];
    for (const photo of media.retained) {
      const row = rowsBySrc.get(photo.src);
      if (row) items.push({ photoId: row.photoId, alt: photo.alt || null, caption: photo.caption || null });
    }
    for (const [index, upload] of uploads.entries()) {
      const { alt, caption } = media.newDetails[index];
      items.push({ photoId: await photoIdFor(writer, upload), alt: alt || null, caption: caption || null });
    }
    await writeGallery(writer, { table: clubPagePhotos, ownerId: id }, items);
    await writeActions(writer, id, media.actions);
    return { id };
  });
}

/** Deletes the page with its photo rows and buttons (each journaled); the photos and files stay. */
export async function deleteClubPage(pageId: number, by: AdminWrite): Promise<SaveResult<null>> {
  return saveAsAdmin([], by, async (writer) => {
    const [existing] = await writer.tx.select({ id: clubPages.id }).from(clubPages).where(eq(clubPages.id, pageId));
    if (existing) await writer.remove(clubPages, { id: pageId });
    return null;
  });
}

/** All pages are one list, in the menu's order. */
export async function readClubPageCircles(executor: Executor): Promise<OrderCircle[]> {
  const rows = await executor.select({ id: clubPages.id, displayOrder: clubPages.displayOrder }).from(clubPages)
    .orderBy(asc(clubPages.displayOrder), asc(clubPages.title));
  return [{ rows: rows.map((row) => ({ id: row.id, place: row.displayOrder })), groups: { pages: rows.map((row) => row.id) } }];
}

/** "Saglabāt izmaiņas" of the arrows on Kluba lapas. */
export function saveClubPageOrder(formData: FormData, by: AdminWrite) {
  return saveListOrder({
    formData, by, numbering: "fromZero", read: readClubPageCircles,
    write: (writer, id, displayOrder) => writer.update(clubPages, { id }, { displayOrder }),
  });
}
