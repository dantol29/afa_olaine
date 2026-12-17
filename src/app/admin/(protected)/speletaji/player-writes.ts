import "server-only";

import { eq } from "drizzle-orm";

import { playerAliases, players } from "@/db/schema";
import { insertPersonAlias, requirePlayer } from "@/lib/admin-club-write";
import {
  AdminInputError, photoIdFor, saveAsAdmin, storeUploads, uploadedFiles, type SaveResult, type StoredUpload,
} from "@/lib/admin-content-write";
import { requireDeletable } from "@/lib/admin-delete-blockers";
import { parseAliasInput } from "@/lib/admin-input/aliases";
import { parsePlayerInput } from "@/lib/admin-input/players";
import { isPersonStatus } from "@/lib/club-labels";
import { isAllowedPosition } from "@/lib/player-positions";
import type { AdminWrite } from "@/lib/write/audit-write";

// Saves of the Spēlētāji screen, kept apart from the Server Actions so tests can run them: a player's card and their
// variants. A player is created and edited without any team; rosters are written on the team's Sastāvs tab. The main
// photo is a shared `photos` row: a new upload or "Noņemt foto" only changes this player's link, the file stays.

const UPLOAD_FOLDER = "players";

const POSITION_ERROR = "Jāizvēlas pozīcija no saraksta.";

/** Creates the player (playerId null) or saves their card. */
export async function savePlayer(playerId: number | null, formData: FormData, by: AdminWrite): Promise<SaveResult<{ id: number }>> {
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
  return saveAsAdmin(uploads, by, async (writer) => {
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
 * Sets one status on every ticked player of the list, in one write; each change is journaled. A player who has that
 * status already, or is gone by now, is left alone.
 */
export async function setPlayersStatus(formData: FormData, by: AdminWrite): Promise<SaveResult<{ changed: number }>> {
  const status = String(formData.get("status") ?? "");
  if (!isPersonStatus(status)) return { error: "Izvēlieties statusu." };
  const ids = [...new Set(formData.getAll("playerId").map(Number))];
  if (ids.length === 0) return { error: "Atzīmējiet spēlētājus." };
  if (!ids.every((id) => Number.isSafeInteger(id) && id > 0)) return { error: "Nederīgs spēlētāju saraksts." };

  return saveAsAdmin([], by, async (writer) => {
    let changed = 0;
    for (const id of ids) {
      const [existing] = await writer.tx.select({ status: players.status }).from(players).where(eq(players.id, id));
      if (!existing || existing.status === status) continue;
      await writer.update(players, { id }, { status });
      changed += 1;
    }
    return { changed };
  });
}

/**
 * Deletes a player nothing refers to (team and entry rosters, game lineups and events, "also staff"); their variants
 * go with them, each journaled. Their photo and its file stay. Already gone: nothing.
 */
export async function deletePlayer(playerId: number, by: AdminWrite): Promise<SaveResult<null>> {
  return saveAsAdmin([], by, async (writer) => {
    const [existing] = await writer.tx.select({ id: players.id }).from(players).where(eq(players.id, playerId));
    if (!existing) return null;
    await requireDeletable(writer, "player", playerId);
    await writer.remove(players, { id: playerId });
    return null;
  });
}

/** Adds a name variant or a source number. A number belongs to one player of its source type. */
export async function addPlayerAlias(playerId: number, formData: FormData, by: AdminWrite): Promise<SaveResult<{ id: number }>> {
  const parsed = parseAliasInput(formData);
  if (parsed.error !== undefined) return { error: parsed.error };

  return saveAsAdmin([], by, async (writer) => {
    await requirePlayer(writer, playerId);
    return insertPersonAlias(writer, playerAliases, playerId, parsed, "Šis avota numurs jau piesaistīts citam spēlētājam.");
  });
}

/** Removes a wrong variant (the place to fix a mistaken match). */
export async function deletePlayerAlias(aliasId: number, by: AdminWrite): Promise<SaveResult<null>> {
  return saveAsAdmin([], by, async (writer) => {
    const [existing] = await writer.tx.select({ id: playerAliases.id }).from(playerAliases).where(eq(playerAliases.id, aliasId));
    if (existing) await writer.remove(playerAliases, { id: aliasId });
    return null;
  });
}
