import "server-only";

import { asc, eq } from "drizzle-orm";
import type { SQLiteColumn } from "drizzle-orm/sqlite-core";

import { db } from "@/db/client";
import { articlePhotos, clubPagePhotos, eventPhotos, photos } from "@/db/schema";
import type { PagePhoto } from "@/lib/club-page-media";
import type { SavedGalleryPhoto } from "@/lib/gallery-list";

// The galleries of articles, events and club pages share one shape (photo, position, alt, caption), so one reader
// serves all three. Photos are shown in the saved order; equal positions keep the order they were added in.

type GalleryTable = typeof articlePhotos | typeof eventPhotos | typeof clubPagePhotos;

/** One owner's gallery rows, in order, with their ids (the admin's gallery list names rows by id). */
export async function loadGalleryRows(table: GalleryTable, ownerColumn: SQLiteColumn, ownerId: number): Promise<(SavedGalleryPhoto & { caption: string | null })[]> {
  return db
    .select({ id: table.id, src: photos.url, alt: table.alt, caption: table.caption })
    .from(table)
    .innerJoin(photos, eq(photos.id, table.photoId))
    .where(eq(ownerColumn, ownerId))
    .orderBy(asc(table.position), asc(table.id));
}

/** One owner's gallery, in order; an empty alt or caption is "". */
export async function loadGallery(table: GalleryTable, ownerColumn: SQLiteColumn, ownerId: number): Promise<PagePhoto[]> {
  const rows = await loadGalleryRows(table, ownerColumn, ownerId);
  return rows.map(({ src, alt, caption }) => ({ src, alt: alt ?? "", caption: caption ?? "" }));
}

export const loadArticleGallery = (articleId: number) => loadGallery(articlePhotos, articlePhotos.articleId, articleId);
export const loadEventGallery = (eventId: number) => loadGallery(eventPhotos, eventPhotos.eventId, eventId);
export const loadArticleGalleryRows = (articleId: number) => loadGalleryRows(articlePhotos, articlePhotos.articleId, articleId);
export const loadEventGalleryRows = (eventId: number) => loadGalleryRows(eventPhotos, eventPhotos.eventId, eventId);
export const loadClubPageGallery = (clubPageId: number) => loadGallery(clubPagePhotos, clubPagePhotos.clubPageId, clubPageId);
