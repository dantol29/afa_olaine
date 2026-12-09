import "server-only";

import { and, eq, ne } from "drizzle-orm";

import { championships, seasons } from "@/db/schema";
import { requireUnreferenced } from "@/lib/admin-club-write";
import {
  AdminInputError, photoIdFor, saveAsAdmin, storeUploads, uploadedFiles, type SaveResult, type StoredUpload,
} from "@/lib/admin-content-write";
import { parseChampionshipInput } from "@/lib/admin-input/championships";
import { championshipHasGames } from "@/lib/admin-sports-data";
import { foldForSearch } from "@/lib/admin-suggestions";

// Saves of a championship's card (Čempionāti), kept apart from the Server Actions so tests can run them. The name is
// unique within the season. A championship with games keeps its season: the season decides the sport and the
// "current" view of every game in it, so a wrong season is fixed with a new championship. The logo is a shared
// `photos` row: a new upload or "Noņemt logo" only changes the link, the file stays.

type AfterCommit = () => void | Promise<void>;

const UPLOAD_FOLDER = "leagues";

/** Creates the championship (championshipId null) or saves its card. */
export async function saveChampionship(championshipId: number | null, formData: FormData, afterCommit: AfterCommit): Promise<SaveResult<{ id: number }>> {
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
  return saveAsAdmin(uploads, afterCommit, async (writer) => {
    const [season] = await writer.tx.select({ id: seasons.id }).from(seasons).where(eq(seasons.id, fields.seasonId));
    if (!season) throw new AdminInputError("Sezona nav atrasta.");
    const sameSeason = await writer.tx.select({ id: championships.id, name: championships.name }).from(championships)
      .where(and(eq(championships.seasonId, fields.seasonId), championshipId === null ? undefined : ne(championships.id, championshipId)));
    if (sameSeason.some((other) => foldForSearch(other.name) === foldForSearch(fields.name))) {
      throw new AdminInputError("Šajā sezonā jau ir čempionāts ar šādu nosaukumu.");
    }

    // undefined leaves the link as it is; null unlinks; the photo row and its file stay either way.
    const logoPhotoId = uploads[0] ? await photoIdFor(writer, uploads[0]) : removeLogo ? null : undefined;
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
  });
}

/** Deletes a championship without entries; one with history is marked not current instead. Its logo file stays. */
export async function deleteChampionship(championshipId: number, afterCommit: AfterCommit): Promise<SaveResult<null>> {
  return saveAsAdmin([], afterCommit, async (writer) => {
    const [existing] = await writer.tx.select({ id: championships.id }).from(championships).where(eq(championships.id, championshipId));
    if (!existing) return null;
    await requireUnreferenced(writer, championships, championshipId, "Čempionātu", "Čempionātu ar vēsturi atzīmējiet kā neaktuālu.");
    await writer.remove(championships, { id: championshipId });
    return null;
  });
}
