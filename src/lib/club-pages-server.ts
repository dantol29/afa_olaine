import "server-only";
import { cachePublicData } from "@/lib/public-data-cache";

import { and, asc, desc, eq, sql } from "drizzle-orm";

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

/** One published club page with its layout, photos and buttons in their saved order; null for a draft or none. */
export async function loadPublishedClubPage(slug: string): Promise<ClubPage | null> {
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
    .where(and(eq(clubPages.slug, slug), eq(clubPages.isPublished, true)));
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

export const getPublishedClubPage = cachePublicData("published-club-page", loadPublishedClubPage);

/** The current slug of the published page that last had `slug`, from the journal of its changes; null when none did. */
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

export const getMovedClubPageSlug = cachePublicData("moved-club-page", loadMovedClubPageSlug);
