import "server-only";
import { asc, eq } from "drizzle-orm";

import { db } from "@/db/client";
import { partners, photos } from "@/db/schema";
import { cachePublicData } from "@/lib/public-data-cache";

// next/image needs a size; a logo whose file size was never recorded is drawn in a box of the usual logo proportions,
// and the CSS height classes of the partner bar and footer scale it anyway.
const UNKNOWN_LOGO_WIDTH = 300;
const UNKNOWN_LOGO_HEIGHT = 120;

export type Partner = typeof partners.$inferSelect;
export type PartnerWithLogo = Partner & { logoUrl: string; logoWidth: number; logoHeight: number };

/** All partners in display order (by record number), with the logo's address and size — shared by the homepage
 *  marquee and the site footer. */
export async function getPartnersForAdmin(): Promise<PartnerWithLogo[]> {
  const rows = await db.select({ partner: partners, logo: { url: photos.url, width: photos.width, height: photos.height } })
    .from(partners)
    .innerJoin(photos, eq(photos.id, partners.photoId))
    .orderBy(asc(partners.id));
  return rows.map(({ partner, logo }) => ({
    ...partner,
    logoUrl: logo.url,
    logoWidth: logo.width ?? UNKNOWN_LOGO_WIDTH,
    logoHeight: logo.height ?? UNKNOWN_LOGO_HEIGHT,
  }));
}

export const getPartners = cachePublicData("partners", getPartnersForAdmin);
