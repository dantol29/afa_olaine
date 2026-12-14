import type { MetadataRoute } from "next";
import { asc, desc, eq } from "drizzle-orm";

import { db } from "@/db/client";
import { clubPagePhotos, clubPages, eventPhotos, events, photos } from "@/db/schema";
import { loadPublishedClubPages } from "@/lib/club-pages-server";
import { playerProfilePath, staffProfilePath } from "@/lib/club-paths";
import { eventPath } from "@/lib/event-path";
import { loadArticles } from "@/lib/jaunumi-server";
import { loadProfilePlayers, loadProfileStaff } from "@/lib/public-profile-data";
import { loadAcademyTeams, loadFutsalTeams } from "@/lib/public-team-data";
import { absoluteSiteUrl, getSiteUrl } from "@/lib/site-url";

export const revalidate = 3600;

/** Google reads at most this many images of one page. */
const MAX_IMAGES_PER_PAGE = 1000;

// The sitemap lists what visitors can open (plan §6, hidden and former): profiles only of people whose profile opens,
// section photos only of active teams. Its own revalidate time applies, so it reads the loaders, not the 60-second
// public cache.

/** Photo URLs of each owner, in gallery order; one query for all owners. */
function groupPhotoUrls(rows: { ownerId: number; url: string }[]): Map<number, string[]> {
  const byOwner = new Map<number, string[]>();
  for (const row of rows) byOwner.set(row.ownerId, [...(byOwner.get(row.ownerId) ?? []), row.url]);
  return byOwner;
}

async function loadEventsWithPhotos() {
  const [eventRows, galleryRows] = await Promise.all([
    db.select({ id: events.id, title: events.title, image: photos.url })
      .from(events)
      .leftJoin(photos, eq(photos.id, events.photoId))
      .orderBy(desc(events.date), desc(events.id)),
    db.select({ ownerId: eventPhotos.eventId, url: photos.url })
      .from(eventPhotos)
      .innerJoin(photos, eq(photos.id, eventPhotos.photoId))
      .orderBy(asc(eventPhotos.position), asc(eventPhotos.id)),
  ]);
  const galleries = groupPhotoUrls(galleryRows);
  return eventRows.map((event) => ({ ...event, gallery: galleries.get(event.id) ?? [] }));
}

async function loadClubPageGalleries(): Promise<Map<number, string[]>> {
  return groupPhotoUrls(await db.select({ ownerId: clubPagePhotos.clubPageId, url: photos.url })
    .from(clubPagePhotos)
    .innerJoin(photos, eq(photos.id, clubPagePhotos.photoId))
    .innerJoin(clubPages, eq(clubPages.id, clubPagePhotos.clubPageId))
    .where(eq(clubPages.isPublished, true))
    .orderBy(asc(clubPagePhotos.position), asc(clubPagePhotos.id)));
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const siteUrl = getSiteUrl();
  const pages = ["", "/jaunumi", "/komanda", "/akademija", "/futzals", "/speles", "/kalendars", "/kontakti"];
  const [articleRows, playerRows, staffRows, customPages, clubPageGalleries, academyTeams, futsalTeams, eventRows] = await Promise.all([
    loadArticles(),
    loadProfilePlayers(),
    loadProfileStaff(),
    loadPublishedClubPages(),
    loadClubPageGalleries(),
    loadAcademyTeams(),
    loadFutsalTeams(),
    loadEventsWithPhotos(),
  ]);
  const imagesFor = (images: (string | null | undefined)[]) => [...new Set(images.flatMap((image) => {
    if (!image?.trim()) return [];
    try {
      const url = new URL(absoluteSiteUrl(image.trim()));
      return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password ? [url.href] : [];
    } catch {
      return [];
    }
  }))].slice(0, MAX_IMAGES_PER_PAGE);

  return [
    ...pages.map((path) => ({
      url: `${siteUrl}${path}`,
      ...(path === "/futzals" ? { images: imagesFor(futsalTeams.map((team) => team.groupPhotoUrl)) } : {}),
      ...(path === "/akademija" ? { images: imagesFor(academyTeams.map((team) => team.groupPhotoUrl)) } : {}),
    })),
    ...articleRows.map((article) => ({
      url: `${siteUrl}${article.path}`,
      images: imagesFor([article.image]),
    })),
    ...eventRows.map((event) => ({
      url: `${siteUrl}${eventPath(event.id, event.title)}`,
      images: imagesFor([event.image, ...event.gallery]),
    })),
    ...playerRows.map((player) => ({
      url: `${siteUrl}${playerProfilePath(player.id)}`,
      images: imagesFor([player.photoUrl]),
    })),
    ...staffRows.map((person) => ({
      url: `${siteUrl}${staffProfilePath(person.id)}`,
      images: imagesFor([person.photoUrl]),
    })),
    ...customPages.map((page) => ({
      url: `${siteUrl}/klubs/${encodeURIComponent(page.slug)}`,
      lastModified: new Date(page.updatedAt),
      images: imagesFor(clubPageGalleries.get(page.id) ?? []),
    })),
  ];
}
