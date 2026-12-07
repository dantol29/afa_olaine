import type { MetadataRoute } from "next";
import { asc, desc } from "drizzle-orm";

import { db } from "@/db/client";
import { articles, coaches, events, players, teams } from "@/db/schema";
import { getPublishedClubPages } from "@/lib/club-pages-server";
import { parseClubPageMedia } from "@/lib/club-page-media";
import { articlePath } from "@/lib/article-path";
import { eventPath } from "@/lib/event-path";
import { absoluteSiteUrl, getSiteUrl } from "@/lib/site-url";

export const revalidate = 3600;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const siteUrl = getSiteUrl();
  const pages = ["", "/jaunumi", "/komanda", "/akademija", "/futzals", "/speles", "/kalendars", "/kontakti"];
  const [articleRows, playerRows, coachRows, customPages, teamRows, eventRows] = await Promise.all([
    db.select({ id: articles.id, slug: articles.slug, image: articles.image }).from(articles).orderBy(desc(articles.date)),
    db.select({ id: players.id, photoUrl: players.photoUrl }).from(players),
    db.select({ id: coaches.id, photoUrl: coaches.photoUrl }).from(coaches),
    getPublishedClubPages(),
    db.select({ groupPhotoUrl: teams.groupPhotoUrl, isMain: teams.isMain, isFutsal: teams.isFutsal }).from(teams).orderBy(asc(teams.sort), asc(teams.id)),
    db.select({ id: events.id, title: events.title, image: events.image, gallery: events.gallery }).from(events).orderBy(desc(events.date)),
  ]);
  const imagesFor = (images: (string | null | undefined)[]) => [...new Set(images.flatMap((image) => {
    if (!image?.trim()) return [];
    try {
      const url = new URL(absoluteSiteUrl(image.trim()));
      return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password ? [url.href] : [];
    } catch {
      return [];
    }
  }))].slice(0, 1000);

  return [
    ...pages.map((path) => ({
      url: `${siteUrl}${path}`,
      ...(path === "/futzals" ? { images: imagesFor(teamRows.filter((team) => team.isFutsal).map((team) => team.groupPhotoUrl)) } : {}),
      ...(path === "/akademija" ? { images: imagesFor(teamRows.filter((team) => !team.isMain && !team.isFutsal).map((team) => team.groupPhotoUrl)) } : {}),
    })),
    ...articleRows.map((article) => ({
      url: `${siteUrl}${articlePath(article)}`,
      images: imagesFor([article.image]),
    })),
    ...eventRows.map((event) => ({
      url: `${siteUrl}${eventPath(event.id, event.title)}`,
      images: imagesFor([event.image, ...(event.gallery?.split("\n") ?? [])]),
    })),
    ...playerRows.map((player) => ({
      url: `${siteUrl}/komanda/speletaji/${player.id}`,
      images: imagesFor([player.id === 67 ? "/player-cutouts/nikoloz-gujabidze.png" : player.photoUrl]),
    })),
    ...coachRows.map((coach) => ({
      url: `${siteUrl}/komanda/treneri/${coach.id}`,
      images: imagesFor([coach.photoUrl]),
    })),
    ...customPages.map((page) => ({
      url: `${siteUrl}/klubs/${encodeURIComponent(page.slug)}`,
      lastModified: new Date(page.updatedAt),
      images: imagesFor(parseClubPageMedia(page.images).photos.map(photo => photo.src)),
    })),
  ];
}
