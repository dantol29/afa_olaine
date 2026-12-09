import "server-only";

import { asc, eq } from "drizzle-orm";

import { homePhotos, siteSettings } from "@/db/schema";
import {
  photoIdFor, saveAsAdmin, storeUploads, uploadedFiles, type SaveResult, type StoredUpload,
} from "@/lib/admin-content-write";
import { parseSettingsInput } from "@/lib/admin-input/site-settings";
import type { AuditWriter } from "@/lib/write/audit-write";

// The save of the settings screen, kept apart from the Server Action so tests can run it. Two things are saved
// together, each through the write layer: the footer details (the single site_settings row) and the homepage photo
// (home_photos). The futsal page text is the futsal sport's description, edited only on the Sezonas screen.
// The form still edits one homepage photo: a new one replaces the list, "Atjaunot noklusējuma attēlu" empties it; the
// photos and their files stay (plan §7, required change 7).

type AfterCommit = () => void | Promise<void>;

/** The settings table holds one row, number 1. */
export const SETTINGS_ID = 1;
const UPLOAD_FOLDER = "homepage";

/** The homepage list becomes `photoId` alone (null: empty). An unchanged photo is not rewritten. */
async function writeHomepagePhoto(writer: AuditWriter, photoId: number | null) {
  const rows = await writer.tx.select({ id: homePhotos.id, photoId: homePhotos.photoId })
    .from(homePhotos)
    .orderBy(asc(homePhotos.position), asc(homePhotos.id));
  const [first, ...rest] = rows;
  const keep = first && first.photoId === photoId ? first : null;
  for (const row of keep ? rest : rows) await writer.remove(homePhotos, { id: row.id });
  if (photoId !== null && !keep) await writer.insert(homePhotos, { photoId, position: 0, createdAt: Date.now() });
}

export async function saveSiteSettings(formData: FormData, afterCommit: AfterCommit): Promise<SaveResult<null>> {
  const parsed = parseSettingsInput(formData);
  if (parsed.error !== undefined) return { error: parsed.error };
  const [photoFile] = uploadedFiles(formData, "homepagePhoto");
  const resetPhoto = formData.get("resetHomepagePhoto") === "on";

  let uploads: StoredUpload[];
  try {
    uploads = await storeUploads(photoFile ? [photoFile] : [], UPLOAD_FOLDER);
  } catch (error) {
    return { error: (error as Error).message };
  }

  return saveAsAdmin(uploads, afterCommit, async (writer) => {
    const now = Date.now();
    const [existing] = await writer.tx.select().from(siteSettings).where(eq(siteSettings.id, SETTINGS_ID));
    if (!existing) await writer.insert(siteSettings, { id: SETTINGS_ID, ...parsed, updatedAt: now });
    // updated_at marks a change, so an unchanged save leaves the row (and the journal) as it was.
    else if (Object.entries(parsed).some(([key, value]) => existing[key as keyof typeof existing] !== value)) {
      await writer.update(siteSettings, { id: SETTINGS_ID }, { ...parsed, updatedAt: now });
    }
    if (uploads[0]) await writeHomepagePhoto(writer, await photoIdFor(writer, uploads[0]));
    else if (resetPhoto) await writeHomepagePhoto(writer, null);
    return null;
  });
}
