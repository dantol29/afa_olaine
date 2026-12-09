import "server-only";

import { asc, eq } from "drizzle-orm";

import { homePhotos, siteSettings, sports } from "@/db/schema";
import {
  AdminInputError, photoIdFor, saveAsAdmin, storeUploads, uploadedFiles, type SaveResult, type StoredUpload,
} from "@/lib/admin-content-write";
import { parseSettingsInput } from "@/lib/admin-input/site-settings";
import { MAX_BODY_LENGTH, MAX_RAW_BODY_LENGTH } from "@/lib/content-limits";
import { richTextHasContent, sanitizeRichText } from "@/lib/rich-text";
import type { AuditWriter } from "@/lib/write/audit-write";

// The save of the settings screen, kept apart from the Server Action so tests can run it. Three things are saved
// together, each through the write layer: the footer details (the single site_settings row), the futsal page text (the
// futsal sport's description, plan §7, required change 2) and the homepage photo (home_photos). The form still edits one homepage photo:
// a new one replaces the list, "Atjaunot noklusējuma attēlu" empties it; the photos and their files stay (plan §7, required change 7).

type AfterCommit = () => void | Promise<void>;

/** The settings table holds one row, number 1. */
export const SETTINGS_ID = 1;
const FUTSAL_SPORT_KEY = "futsal";
const UPLOAD_FOLDER = "homepage";
const TOO_LONG = "Futzāla lapas apraksts ir pārāk garš.";

/** The futsal text as stored: sanitized HTML, or null when the editor holds nothing (the page then shows no block). */
type FutsalInput = { value: string | null; error?: undefined } | { error: string; value?: undefined };

function parseFutsalDescription(formData: FormData): FutsalInput | null {
  const raw = formData.get("futsalDescription");
  if (typeof raw !== "string") return null;
  if (raw.length > MAX_RAW_BODY_LENGTH) return { error: TOO_LONG };
  const html = sanitizeRichText(raw);
  if (html.length > MAX_BODY_LENGTH) return { error: TOO_LONG };
  return { value: richTextHasContent(html) ? html : null };
}

async function writeFutsalDescription(writer: AuditWriter, description: string | null) {
  const [futsal] = await writer.tx.select({ id: sports.id }).from(sports).where(eq(sports.key, FUTSAL_SPORT_KEY));
  if (futsal) await writer.update(sports, { id: futsal.id }, { description });
  // Without the futsal sport there is no futsal page to describe; only a written text is worth a refusal.
  else if (description !== null) throw new AdminInputError("Futzāla sporta veids nav atrasts, aprakstu nevar saglabāt.");
}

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
  const futsal = parseFutsalDescription(formData);
  if (futsal?.error !== undefined) return { error: futsal.error };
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
    if (futsal) await writeFutsalDescription(writer, futsal.value ?? null);
    if (uploads[0]) await writeHomepagePhoto(writer, await photoIdFor(writer, uploads[0]));
    else if (resetPhoto) await writeHomepagePhoto(writer, null);
    return null;
  });
}
