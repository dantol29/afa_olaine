import "server-only";
import { cachePublicData } from "@/lib/public-data-cache";

import { and, asc, desc, eq, sql } from "drizzle-orm";
import { cache } from "react";

import { db } from "@/db/client";
import { auditLog, clubPageActions, clubPages } from "@/db/schema";
import type { ClubPageMedia } from "@/lib/club-page-media";
import { loadClubPageGallery } from "@/lib/gallery-server";

// Club pages (/klubs/<slug>). A draft (not published) is not on the site at all. The page's photos and buttons live in
// their own tables in schema 1.0.0 and are read back into the same media shape the page always rendered.

/** Published club pages for the menu, in the admin order. */
export async function loadPublishedClubPages() {
  return db
    .select({
      id: clubPages.id,
      title: clubPages.title,
      slug: clubPages.slug,
      description: clubPages.description,
      updatedAt: clubPages.updatedAt,
    })
    .from(clubPages)
    .where(eq(clubPages.isPublished, true))
    .orderBy(asc(clubPages.displayOrder), asc(clubPages.title));
}

export const getPublishedClubPages = cachePublicData("published-club-pages", loadPublishedClubPages);

export type ClubPage = {
  title: string;
  slug: string;
  description: string;
  /** HTML; sanitised again when rendered. */
  body: string;
  updatedAt: number;
  media: ClubPageMedia;
};

/** The id of the published page at `slug`; null for a draft or none. A light lookup, never cached: see clubPageBySlug. */
export async function findPublishedClubPageId(slug: string): Promise<number | null> {
  const [page] = await db.select({ id: clubPages.id }).from(clubPages).where(and(eq(clubPages.slug, slug), eq(clubPages.isPublished, true)));
  return page?.id ?? null;
}

/** One published club page with its layout, photos and buttons in their saved order, by id; null for a draft or none. */
export async function loadPublishedClubPageById(id: number): Promise<ClubPage | null> {
  const [page] = await db
    .select({
      id: clubPages.id,
      title: clubPages.title,
      slug: clubPages.slug,
      description: clubPages.description,
      body: clubPages.body,
      updatedAt: clubPages.updatedAt,
      layout: clubPages.layout,
    })
    .from(clubPages)
    .where(and(eq(clubPages.id, id), eq(clubPages.isPublished, true)));
  if (!page) return null;
  const [photos, actions] = await Promise.all([
    loadClubPageGallery(page.id),
    db.select({ label: clubPageActions.label, href: clubPageActions.href, style: clubPageActions.style, newTab: clubPageActions.newTab })
      .from(clubPageActions)
      .where(eq(clubPageActions.clubPageId, page.id))
      .orderBy(asc(clubPageActions.position), asc(clubPageActions.id)),
  ]);
  const { title, description, body, updatedAt, layout } = page;
  return { title, slug: page.slug, description, body, updatedAt, media: { layout, photos, actions } };
}

/** The slug is looked up first and only a found page is loaded through `loadPage`, by its id. The public cache writes
 *  a file per key, so keying it by the address would let any made-up address add one. */
export async function clubPageBySlug(slug: string, loadPage: (id: number) => Promise<ClubPage | null>): Promise<ClubPage | null> {
  const id = await findPublishedClubPageId(slug);
  return id === null ? null : loadPage(id);
}

export function loadPublishedClubPage(slug: string) {
  return clubPageBySlug(slug, loadPublishedClubPageById);
}

const getPublishedClubPageById = cachePublicData("published-club-page", loadPublishedClubPageById);

/** For the club page: its metadata and body share one lookup per request. */
export const getPublishedClubPage = cache((slug: string) => clubPageBySlug(slug, getPublishedClubPageById));

/** The current slug of the published page that last had `slug`, from the journal of its changes; null when none did.
 *  Only an address that opens no page asks, and it is not cached: a cached answer would be a file per made-up address.
 *  The journal has no index for this, so all of it is read each time: about 6 ms per 200 000 rows, far more than the
 *  club writes in years; past that, keep the renames in memory. */
export async function loadMovedClubPageSlug(slug: string): Promise<string | null> {
  const [renamed] = await db.select({ recordKey: auditLog.recordKey })
    .from(auditLog)
    .where(and(eq(auditLog.tableName, "club_pages"), eq(auditLog.action, "update"), sql`json_extract(${auditLog.beforeJson}, '$.slug') = ${slug}`))
    .orderBy(desc(auditLog.id))
    .limit(1);
  if (!renamed) return null;
  const [page] = await db.select({ slug: clubPages.slug }).from(clubPages)
    .where(and(eq(clubPages.id, Number(renamed.recordKey)), eq(clubPages.isPublished, true)));
  return page && page.slug !== slug ? page.slug : null;
}

export const getMovedClubPageSlug = cache(loadMovedClubPageSlug);
