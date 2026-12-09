import "server-only";

import { eq } from "drizzle-orm";

import { playerAliases, players } from "@/db/schema";
import { insertPersonAlias, requirePlayer, requireUnreferenced } from "@/lib/admin-club-write";
import {
  AdminInputError, photoIdFor, saveAsAdmin, storeUploads, uploadedFiles, type SaveResult, type StoredUpload,
} from "@/lib/admin-content-write";
import { parseAliasInput } from "@/lib/admin-input/aliases";
import { parsePlayerInput } from "@/lib/admin-input/players";
import { isAllowedPosition } from "@/lib/player-positions";

// Saves of the Spēlētāji screen, kept apart from the Server Actions so tests can run them: a player's card and their
// variants. A player is created and edited without any team; rosters are written on the team's Sastāvs tab. The main
// photo is a shared `photos` row: a new upload or "Noņemt foto" only changes this player's link, the file stays.

type AfterCommit = () => void | Promise<void>;

const UPLOAD_FOLDER = "players";

const POSITION_ERROR = "Jāizvēlas pozīcija no saraksta.";

/** Creates the player (playerId null) or saves their card. */
export async function savePlayer(playerId: number | null, formData: FormData, afterCommit: AfterCommit): Promise<SaveResult<{ id: number }>> {
  const parsed = parsePlayerInput(formData);
  if (parsed.error !== undefined) return { error: parsed.error };
  const [photoFile] = uploadedFiles(formData, "photo");

  let uploads: StoredUpload[];
  try {
    uploads = await storeUploads(photoFile ? [photoFile] : [], UPLOAD_FOLDER);
  } catch (error) {
    return { error: (error as Error).message };
  }

  const { removePhoto, ...fields } = parsed;
  return saveAsAdmin(uploads, afterCommit, async (writer) => {
    const existing = playerId === null ? null : await requirePlayer(writer, playerId);
    if (!isAllowedPosition(fields.position, existing?.position)) throw new AdminInputError(POSITION_ERROR);
    // undefined leaves the link as it is; null unlinks; the photo row and its file stay either way.
    const photoId = uploads[0] ? await photoIdFor(writer, uploads[0]) : removePhoto ? null : undefined;
    const { id } = playerId === null
      ? await writer.insert(players, { ...fields, photoId: photoId ?? null, createdAt: Date.now() })
      : await writer.update(players, { id: playerId }, { ...fields, photoId });
    return { id };
  });
}

/**
 * Deletes a player nothing refers to (team and entry rosters, game lineups and events, "also staff"); their variants
 * go with them, each journaled. Their photo and its file stay. Already gone: nothing.
 */
export async function deletePlayer(playerId: number, afterCommit: AfterCommit): Promise<SaveResult<null>> {
  return saveAsAdmin([], afterCommit, async (writer) => {
    const [existing] = await writer.tx.select({ id: players.id }).from(players).where(eq(players.id, playerId));
    if (!existing) return null;
    await requireUnreferenced(
      writer, players, playerId, "Spēlētāju",
      "Spēlētāju ar vēsturi paslēpiet vai atzīmējiet kā bijušo; kļūdainu sastāva rindu var noņemt komandas sastāvā.",
    );
    await writer.remove(players, { id: playerId });
    return null;
  });
}

/** Adds a name variant or a source number. A number belongs to one player of its source type. */
export async function addPlayerAlias(playerId: number, formData: FormData, afterCommit: AfterCommit): Promise<SaveResult<{ id: number }>> {
  const parsed = parseAliasInput(formData);
  if (parsed.error !== undefined) return { error: parsed.error };

  return saveAsAdmin([], afterCommit, async (writer) => {
    await requirePlayer(writer, playerId);
    return insertPersonAlias(writer, playerAliases, playerId, parsed, "Šis avota numurs jau piesaistīts citam spēlētājam.");
  });
}

/** Removes a wrong variant (the place to fix a mistaken match). */
export async function deletePlayerAlias(aliasId: number, afterCommit: AfterCommit): Promise<SaveResult<null>> {
  return saveAsAdmin([], afterCommit, async (writer) => {
    const [existing] = await writer.tx.select({ id: playerAliases.id }).from(playerAliases).where(eq(playerAliases.id, aliasId));
    if (existing) await writer.remove(playerAliases, { id: aliasId });
    return null;
  });
}
