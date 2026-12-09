import "server-only";
import { cachePublicData } from "@/lib/public-data-cache";
import { asc, eq } from "drizzle-orm";

import { db } from "@/db/client";
import { homePhotos, photos, siteSettings } from "@/db/schema";
import { loadFutsalDescription } from "@/lib/public-team-data";
import { normalizePublicContactEmail } from "@/lib/public-contact-email";

export type SiteSettings = {
  legalName: string;
  legalAddress: string;
  regNr: string;
  bankName: string;
  bankAccount: string;
  bankCode: string;
  stadiumAddress: string;
  phone: string;
  email: string;
};

/** Current live footer content, shown in the admin form when the settings row is missing (and if the DB read fails).
 *  Reading never creates the row: every write goes through the write layer. */
const DEFAULT_SITE_SETTINGS: SiteSettings = {
  legalName: 'Biedrība "Futbola klubs Olaine"',
  legalAddress: "Parka 11 - 16, Olaine, Olaines novads, LV-2114",
  regNr: "50008130491",
  bankName: 'AS "Swedbank"',
  bankAccount: "LV44HABA0551028093917",
  bankCode: "HABALV22",
  stadiumAddress: "Zeiferta 4, Olaine",
  phone: "+371 29332883",
  email: "info@afaolaine.lv",
};

const SETTINGS_ID = 1;

/** Public contact details must reflect the saved database row exactly. */
export const getPublicSiteSettings = cachePublicData("site-settings", async function getPublicSiteSettings(): Promise<SiteSettings> {
  const [row] = await db
    .select()
    .from(siteSettings)
    .where(eq(siteSettings.id, SETTINGS_ID));

  if (!row) throw new Error("Site settings are missing from the database.");
  return row;
});

/** The club's editable legal/bank/contact details shown in the site footer, for the admin form. Singleton row id 1;
 *  a missing row shows the defaults without writing them. */
export async function getSiteSettings(): Promise<SiteSettings> {
  try {
    const [row] = await db
      .select()
      .from(siteSettings)
      .where(eq(siteSettings.id, SETTINGS_ID));
    return row ? { ...row, email: normalizePublicContactEmail(row.email) } : DEFAULT_SITE_SETTINGS;
  } catch {
    return DEFAULT_SITE_SETTINGS;
  }
}

/** The futsal section text for the admin form: the futsal sport's description, an empty field when not written. */
export async function getFutsalDescription(): Promise<string> {
  return (await loadFutsalDescription()) ?? "";
}

/** The first homepage photo (gallery order, then record number), or null. */
export async function loadHomepagePhoto(): Promise<string | null> {
  const [first] = await db.select({ url: photos.url })
    .from(homePhotos)
    .innerJoin(photos, eq(photos.id, homePhotos.photoId))
    .orderBy(asc(homePhotos.position), asc(homePhotos.id))
    .limit(1);
  return first?.url ?? null;
}

export const getHomepagePhoto = cachePublicData("homepage-photo", loadHomepagePhoto);
