import "server-only";

import { and, eq, inArray } from "drizzle-orm";

import { players, seasons, teamRosters, teams } from "@/db/schema";
import { requirePlayer } from "@/lib/admin-club-write";
import {
  AdminInputError, photoIdFor, saveAsAdmin, storeUploads, uploadedFiles, type SaveResult, type StoredUpload,
} from "@/lib/admin-content-write";
import { parseNewRosterPlayerInput, parseRequiredId, parseRosterRowInput, parseRowIds } from "@/lib/admin-input/players";
import { isAllowedPosition } from "@/lib/player-positions";
import type { AuditWriter } from "@/lib/write/audit-write";
import type { Executor } from "@/lib/write/table-keys";

// Saves of the Komandas → Sastāvs tab, kept apart from the Server Actions so tests can run them. A roster row is one
// player in one team for one season (unique), with this team's number, position and photo, and "aizgājis". The
// season is always of the team's sport. Group actions never touch a row the receiving roster already has, except
// that a row marked "aizgājis" gets the mark cleared (the player came back). New rows from a move or a copy have no
// number, position or photo: the admin takes them from the profile where they fit. Photos are shared `photos` rows;
// replacing, unlinking or removing a row leaves the file.

type AfterCommit = () => void | Promise<void>;

const UPLOAD_FOLDER = "players";

/** What a group action did to one player of the receiving roster. */
export type Placement = "added" | "returned" | "already";

type RosterRow = typeof teamRosters.$inferSelect;

async function requireTeam(executor: Executor, teamId: number) {
  const [team] = await executor.select().from(teams).where(eq(teams.id, teamId));
  if (!team) throw new AdminInputError("Komanda nav atrasta.");
  return team;
}

/** The team and a season of its sport (a roster's season is always of the team's sport). */
export async function requireTeamSeason(executor: Executor, teamId: number, seasonId: number) {
  const team = await requireTeam(executor, teamId);
  const [season] = await executor.select().from(seasons).where(eq(seasons.id, seasonId));
  if (!season) throw new AdminInputError("Sezona nav atrasta.");
  if (season.sportId !== team.sportId) throw new AdminInputError("Sezonai jābūt komandas sporta veida sezonai.");
  return { team, season };
}

async function requireRow(writer: AuditWriter, rowId: number): Promise<RosterRow> {
  const [row] = await writer.tx.select().from(teamRosters).where(eq(teamRosters.id, rowId));
  if (!row) throw new AdminInputError("Sastāva rinda nav atrasta.");
  return row;
}

async function findRow(writer: AuditWriter, playerId: number, teamId: number, seasonId: number): Promise<RosterRow | undefined> {
  const [row] = await writer.tx.select().from(teamRosters)
    .where(and(eq(teamRosters.playerId, playerId), eq(teamRosters.teamId, teamId), eq(teamRosters.seasonId, seasonId)));
  return row;
}

/** The number, position and photo a new roster row starts with; by default none. */
export type RosterFields = Pick<RosterRow, "number" | "position" | "photoId">;

/**
 * Puts a player into a roster by the group rule: a new row, a cleared "aizgājis", or nothing. A new row starts empty
 * unless `fields` are given (the new season carries them over inside the same team); a row that exists is never
 * given them.
 */
export async function placeInRoster(
  writer: AuditWriter, playerId: number, teamId: number, seasonId: number, fields?: RosterFields,
  /** The row as the caller already read it (null: known to be absent); saves one read per player in a big group. */
  known?: RosterRow | null,
): Promise<Placement> {
  const existing = known !== undefined ? known ?? undefined : await findRow(writer, playerId, teamId, seasonId);
  if (!existing) {
    await writer.insert(teamRosters, { playerId, teamId, seasonId, ...fields, createdAt: Date.now() });
    return "added";
  }
  if (!existing.hasLeft) return "already";
  await writer.update(teamRosters, { id: existing.id }, { hasLeft: false });
  return "returned";
}

/** "Pievienot spēlētāju" with an existing player. A player already in this roster is refused, one who left is back. */
export async function addRosterPlayer(
  teamId: number, seasonId: number, playerId: number, afterCommit: AfterCommit,
): Promise<SaveResult<{ placement: Placement }>> {
  return saveAsAdmin([], afterCommit, async (writer) => {
    await requireTeamSeason(writer.tx, teamId, seasonId);
    await requirePlayer(writer, playerId);
    const placement = await placeInRoster(writer, playerId, teamId, seasonId);
    if (placement === "already") throw new AdminInputError("Šis spēlētājs jau ir šīs komandas sastāvā šajā sezonā.");
    return { placement };
  });
}

/** "Pievienot spēlētāju" → "jauns spēlētājs": the player record (name and birthdate required) and the roster row. */
export async function addNewRosterPlayer(
  teamId: number, seasonId: number, formData: FormData, afterCommit: AfterCommit,
): Promise<SaveResult<{ playerId: number }>> {
  const parsed = parseNewRosterPlayerInput(formData);
  if (parsed.error !== undefined) return { error: parsed.error };
  return saveAsAdmin([], afterCommit, async (writer) => {
    await requireTeamSeason(writer.tx, teamId, seasonId);
    const player = await writer.insert(players, { ...parsed, createdAt: Date.now() });
    await writer.insert(teamRosters, { playerId: player.id, teamId, seasonId, createdAt: Date.now() });
    return { playerId: player.id };
  });
}

/** One row's number, position, photo in this team's kit and "aizgājis". */
export async function saveRosterRow(rowId: number, formData: FormData, afterCommit: AfterCommit): Promise<SaveResult<null>> {
  const parsed = parseRosterRowInput(formData);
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
    const row = await requireRow(writer, rowId);
    if (!isAllowedPosition(fields.position, row.position)) throw new AdminInputError("Jāizvēlas pozīcija no saraksta.");
    const photoId = uploads[0] ? await photoIdFor(writer, uploads[0]) : removePhoto ? null : undefined;
    await writer.update(teamRosters, { id: rowId }, { ...fields, photoId });
    return null;
  });
}

/** "ņemt no profila": the player's main number and position fill the row's empty ones; filled values stay. */
export async function takeFromProfile(rowId: number, afterCommit: AfterCommit): Promise<SaveResult<null>> {
  return saveAsAdmin([], afterCommit, async (writer) => {
    const row = await requireRow(writer, rowId);
    const player = await requirePlayer(writer, row.playerId);
    await writer.update(teamRosters, { id: rowId }, {
      number: row.number ?? player.number,
      position: row.position ?? player.position,
    });
    return null;
  });
}

/** Removes a row typed by mistake. The player stays (possibly without a team); the photo and its file stay. */
export async function removeRosterRow(rowId: number, afterCommit: AfterCommit): Promise<SaveResult<null>> {
  return saveAsAdmin([], afterCommit, async (writer) => {
    const [row] = await writer.tx.select({ id: teamRosters.id }).from(teamRosters).where(eq(teamRosters.id, rowId));
    if (row) await writer.remove(teamRosters, { id: rowId });
    return null;
  });
}

/**
 * "Pārcelt atzīmētos uz…" inside one season: each ticked row of this roster is marked "aizgājis" and the player is
 * placed into the other team of the same sport by the group rule.
 */
export async function moveRosterRows(
  teamId: number, seasonId: number, formData: FormData, afterCommit: AfterCommit,
): Promise<SaveResult<Record<Placement, number>>> {
  const rows = parseRowIds(formData);
  if (rows.error !== undefined) return { error: rows.error };
  const target = parseRequiredId(formData.get("targetTeamId"), "Jāizvēlas komanda, uz kuru pārcelt.");
  if (target.error !== undefined) return { error: target.error };

  return saveAsAdmin([], afterCommit, async (writer) => {
    const { team } = await requireTeamSeason(writer.tx, teamId, seasonId);
    const targetTeam = await requireTeam(writer.tx, target.id);
    if (targetTeam.id === team.id) throw new AdminInputError("Jāizvēlas cita komanda.");
    if (targetTeam.sportId !== team.sportId) throw new AdminInputError("Pārcelt var tikai uz tā paša sporta veida komandu šajā sezonā.");
    const moved = await writer.tx.select().from(teamRosters).where(inArray(teamRosters.id, rows.ids));
    if (moved.length !== rows.ids.length || moved.some((row) => row.teamId !== teamId || row.seasonId !== seasonId)) {
      throw new AdminInputError("Atzīmētās rindas vairs nav šajā sastāvā. Atjaunojiet lapu.");
    }
    const counts: Record<Placement, number> = { added: 0, returned: 0, already: 0 };
    for (const row of moved) {
      await writer.update(teamRosters, { id: row.id }, { hasLeft: true });
      counts[await placeInRoster(writer, row.playerId, targetTeam.id, seasonId)] += 1;
    }
    return counts;
  });
}

/**
 * "Kopēt sastāvu no…": the players of another team's roster (a season of that team's sport; those marked
 * "aizgājis" stay behind) are placed into this roster by the group rule.
 */
export async function copyRoster(
  teamId: number, seasonId: number, formData: FormData, afterCommit: AfterCommit,
): Promise<SaveResult<Record<Placement, number>>> {
  const source = parseRequiredId(formData.get("sourceTeamId"), "Jāizvēlas komanda, no kuras kopēt.");
  if (source.error !== undefined) return { error: source.error };
  const sourceSeason = parseRequiredId(formData.get("sourceSeasonId"), "Jāizvēlas sezona, no kuras kopēt.");
  if (sourceSeason.error !== undefined) return { error: sourceSeason.error };

  return saveAsAdmin([], afterCommit, async (writer) => {
    await requireTeamSeason(writer.tx, teamId, seasonId);
    await requireTeamSeason(writer.tx, source.id, sourceSeason.id);
    // Carrying this team's own roster into another season is the new season, where number, position and photo are
    // kept; a copy leaves them empty, so it takes only another team's roster.
    if (source.id === teamId) throw new AdminInputError("Jāizvēlas cita komanda. Savu sastāvu nākamajā sezonā pārnes jaunās sezonas vednis.");
    const sourceRows = await writer.tx.select().from(teamRosters).where(and(
      eq(teamRosters.teamId, source.id), eq(teamRosters.seasonId, sourceSeason.id), eq(teamRosters.hasLeft, false),
    ));
    const counts: Record<Placement, number> = { added: 0, returned: 0, already: 0 };
    for (const row of sourceRows) counts[await placeInRoster(writer, row.playerId, teamId, seasonId)] += 1;
    return counts;
  });
}
