import "server-only";

import { asc, eq } from "drizzle-orm";
import type { SQLiteColumn } from "drizzle-orm/sqlite-core";

import { db } from "@/db/client";
import { articlePhotos, clubPagePhotos, eventPhotos, photos } from "@/db/schema";
import type { PagePhoto } from "@/lib/club-page-media";

// The galleries of articles, events and club pages share one shape (photo, position, alt, caption), so one reader
// serves all three. Photos are shown in the saved order; equal positions keep the order they were added in.

type GalleryTable = typeof articlePhotos | typeof eventPhotos | typeof clubPagePhotos;

/** One owner's gallery, in order; an empty alt or caption is "". */
export async function loadGallery(table: GalleryTable, ownerColumn: SQLiteColumn, ownerId: number): Promise<PagePhoto[]> {
  const rows = await db
    .select({ src: photos.url, alt: table.alt, caption: table.caption })
    .from(table)
    .innerJoin(photos, eq(photos.id, table.photoId))
    .where(eq(ownerColumn, ownerId))
    .orderBy(asc(table.position), asc(table.id));
  return rows.map(({ src, alt, caption }) => ({ src, alt: alt ?? "", caption: caption ?? "" }));
}

export const loadArticleGallery = (articleId: number) => loadGallery(articlePhotos, articlePhotos.articleId, articleId);
export const loadEventGallery = (eventId: number) => loadGallery(eventPhotos, eventPhotos.eventId, eventId);
export const loadClubPageGallery = (clubPageId: number) => loadGallery(clubPagePhotos, clubPagePhotos.clubPageId, clubPageId);
