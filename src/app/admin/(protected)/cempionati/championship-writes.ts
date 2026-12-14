import "server-only";

import { and, eq, like, ne } from "drizzle-orm";

import { championships, photos, seasons } from "@/db/schema";
import {
  AdminInputError, photoIdFor, saveAsAdmin, storeUploads, uploadedFiles, type SaveResult, type StoredUpload,
} from "@/lib/admin-content-write";
import { requireDeletable } from "@/lib/admin-delete-blockers";
import { parseChampionshipInput } from "@/lib/admin-input/championships";
import { championshipHasGames } from "@/lib/admin-sports-data";
import { foldForSearch } from "@/lib/admin-suggestions";
import { readHomeChoice } from "@/lib/home-championship-server";
import { keepMainChampionship, pinMain } from "@/lib/home-championship-write";
import type { AdminWrite } from "@/lib/write/audit-write";

// Saves of a championship's card (Čempionāti), kept apart from the Server Actions so tests can run them. The name is
// unique within the season. A championship with games keeps its season: the season decides the sport and the
// "current" view of every game in it, so a wrong season is fixed with a new championship. The logo is a shared
// `photos` row: a new upload, an already stored logo or "Noņemt logo" only changes the link, the file stays.

const UPLOAD_FOLDER = "leagues";
const MAIN_CHANGED_TEXT = "Galvenais čempionāts jau ir cits; pārlādējiet lapu.";
const ALREADY_MAIN_TEXT = "Šis čempionāts jau ir galvenais; pārlādējiet lapu.";
const NOT_ELIGIBLE_TEXT = "Šis čempionāts vairs nevar būt galvenais; pārlādējiet lapu.";

/** Creates the championship (championshipId null) or saves its card. The card does not choose the homepage's main
 *  championship: it stays while it may still be it (keepMainChampionship). */
export async function saveChampionship(championshipId: number | null, formData: FormData, by: AdminWrite): Promise<SaveResult<{ id: number }>> {
  const parsed = parseChampionshipInput(formData);
  if (parsed.error !== undefined) return { error: parsed.error };
  const [logoFile] = uploadedFiles(formData, "logo");

  let uploads: StoredUpload[];
  try {
    uploads = await storeUploads(logoFile ? [logoFile] : [], UPLOAD_FOLDER);
  } catch (error) {
    return { error: (error as Error).message };
  }

  const { removeLogo, ...fields } = parsed;
  return saveAsAdmin(uploads, by, (writer) => keepMainChampionship(writer, async () => {
    const [season] = await writer.tx.select({ id: seasons.id }).from(seasons).where(eq(seasons.id, fields.seasonId));
    if (!season) throw new AdminInputError("Sezona nav atrasta.");
    const sameSeason = await writer.tx.select({ id: championships.id, name: championships.name }).from(championships)
      .where(and(eq(championships.seasonId, fields.seasonId), championshipId === null ? undefined : ne(championships.id, championshipId)));
    if (sameSeason.some((other) => foldForSearch(other.name) === foldForSearch(fields.name))) {
      throw new AdminInputError("Šajā sezonā jau ir čempionāts ar šādu nosaukumu.");
    }

    // An already stored league logo, linked as it is: no second copy of the file.
    let chosenPhotoId: number | undefined;
    const chosen = Number(formData.get("existingLogoId") || 0);
    if (chosen && !uploads[0]) {
      const [photo] = await writer.tx.select({ id: photos.id }).from(photos)
        .where(and(eq(photos.id, chosen), like(photos.url, `/uploads/${UPLOAD_FOLDER}/%`)));
      if (!photo) throw new AdminInputError("Izvēlētais logo nav atrasts.");
      chosenPhotoId = photo.id;
    }
    // undefined leaves the link as it is; null unlinks; the photo row and its file stay either way.
    const logoPhotoId = uploads[0] ? await photoIdFor(writer, uploads[0]) : chosenPhotoId ?? (removeLogo ? null : undefined);
    if (championshipId === null) {
      const { id } = await writer.insert(championships, { ...fields, logoPhotoId: logoPhotoId ?? null, createdAt: Date.now() });
      return { id };
    }
    const [existing] = await writer.tx.select().from(championships).where(eq(championships.id, championshipId));
    if (!existing) throw new AdminInputError("Čempionāts nav atrasts.");
    if (existing.seasonId !== fields.seasonId && await championshipHasGames(writer.tx, championshipId)) {
      throw new AdminInputError("Čempionātam ir spēles, tāpēc sezonu mainīt nevar. Kļūdu labo ar jaunu čempionātu.");
    }
    await writer.update(championships, { id: championshipId }, { ...fields, logoPhotoId });
    return { id: championshipId };
  }));
}

/** Deletes a championship without entries; one with history is marked not current instead. Its logo file stays. */
export async function deleteChampionship(championshipId: number, by: AdminWrite): Promise<SaveResult<null>> {
  return saveAsAdmin([], by, async (writer) => {
    const [existing] = await writer.tx.select({ id: championships.id }).from(championships).where(eq(championships.id, championshipId));
    if (!existing) return null;
    await requireDeletable(writer, "championship", championshipId);
    await writer.remove(championships, { id: championshipId });
    return null;
  });
}

/** «Padarīt par galveno». `shownMainId` is the main one the window named: a choice made on a stale page is refused. */
export async function makeMainChampionship(championshipId: number, shownMainId: number | null, by: AdminWrite): Promise<SaveResult<null>> {
  return saveAsAdmin([], by, async (writer) => {
    const { mainId, candidates } = await readHomeChoice(writer.tx);
    if (mainId !== shownMainId) throw new AdminInputError(MAIN_CHANGED_TEXT);
    if (!candidates.some((candidate) => candidate.id === championshipId)) throw new AdminInputError(NOT_ELIGIBLE_TEXT);
    if (mainId === championshipId) throw new AdminInputError(ALREADY_MAIN_TEXT);
    await pinMain(writer, championshipId);
    return null;
  });
}
