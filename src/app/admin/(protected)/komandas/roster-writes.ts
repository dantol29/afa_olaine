import "server-only";

import { and, eq, inArray } from "drizzle-orm";

import { players, seasons, sports, teamRosters, teams } from "@/db/schema";
import { parseBatch, saveBatch, type BatchSaveResult } from "@/lib/admin-batch";
import { MAX_BATCH_UPLOAD_BYTES, UPLOAD_LIMIT_TEXT } from "@/lib/admin-batch-fields";
import { requirePlayer } from "@/lib/admin-club-write";
import {
  AdminInputError, photoIdFor, saveAsAdmin, storeUploads, uploadedFiles, type SaveResult, type StoredUpload,
} from "@/lib/admin-content-write";
import { parseNewRosterPlayerInput, parseRequiredId, parseRosterRowInput, parseRowIds } from "@/lib/admin-input/players";
import { isAllowedPosition } from "@/lib/player-positions";
import { versionOf } from "@/lib/preview/version";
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

type NewRowTarget = { teamId: number; seasonId: number };

/**
 * A new row of the tab: an existing player (one already in this roster is refused, one who left is back) or a new one
 * typed in (the player record and the roster row). Gives the player's number.
 */
async function addToRoster(writer: AuditWriter, { teamId, seasonId }: NewRowTarget, data: FormData): Promise<number> {
  if (data.has("playerId")) {
    const target = parseRequiredId(data.get("playerId"), "Jāizvēlas spēlētājs.");
    if (target.error !== undefined) throw new AdminInputError(target.error);
    await requirePlayer(writer, target.id);
    if (await placeInRoster(writer, target.id, teamId, seasonId) === "already") {
      throw new AdminInputError("Šis spēlētājs jau ir šīs komandas sastāvā šajā sezonā.");
    }
    return target.id;
  }
  const parsed = parseNewRosterPlayerInput(data);
  if (parsed.error !== undefined) throw new AdminInputError(parsed.error);
  const player = await writer.insert(players, { ...parsed, createdAt: Date.now() });
  await writer.insert(teamRosters, { playerId: player.id, teamId, seasonId, createdAt: Date.now() });
  return player.id;
}

/** What the tab shows of a row and may change. */
export const rosterVersion = (row: Pick<RosterRow, "number" | "position" | "photoId" | "hasLeft">) =>
  versionOf([row.number, row.position, row.photoId, row.hasLeft]);

/**
 * "Saglabāt izmaiņas" of the tab (row kind "r"): each row's number, position, photo in this team's kit and "aizgājis",
 * new players and rows typed by mistake taken out (the player stays, possibly without a team; the file stays). The
 * photos are stored before the transaction and deleted again if the save is refused.
 */
export async function saveRosterChanges(
  teamId: number, seasonId: number, formData: FormData, afterCommit: AfterCommit,
): Promise<BatchSaveResult> {
  const photos = (parseBatch(formData, ["r"])?.updated ?? []).flatMap((row) => {
    const [file] = uploadedFiles(row.data, "photo");
    return file ? [{ id: row.id, file }] : [];
  });
  // The browser refuses this first; the server does too, since the request limit is not far above it.
  if (photos.reduce((total, { file }) => total + file.size, 0) > MAX_BATCH_UPLOAD_BYTES) return { error: UPLOAD_LIMIT_TEXT };

  let uploads: StoredUpload[];
  try {
    uploads = await storeUploads(photos.map(({ file }) => file), UPLOAD_FOLDER);
  } catch (error) {
    return { error: (error as Error).message };
  }
  const uploadOf = new Map(photos.map(({ id }, index) => [id, uploads[index]]));

  return saveBatch(formData, ["r"], afterCommit, async (writer) => {
    await requireTeamSeason(writer.tx, teamId, seasonId);
    const find = async (id: number) => {
      const [row] = await writer.tx.select().from(teamRosters)
        .where(and(eq(teamRosters.id, id), eq(teamRosters.teamId, teamId), eq(teamRosters.seasonId, seasonId)));
      return row;
    };
    return {
      rows: {
        r: {
          readVersion: async (id) => {
            const row = await find(id);
            return row ? rosterVersion(row) : null;
          },
          remove: (id) => writer.remove(teamRosters, { id }),
          update: async (id, data) => {
            const parsed = parseRosterRowInput(data);
            if (parsed.error !== undefined) throw new AdminInputError(parsed.error);
            const { removePhoto, ...fields } = parsed;
            const row = (await find(id))!;
            // "Ņemt no profila" may bring the profile's position even when it is not one of the list.
            const player = await requirePlayer(writer, row.playerId);
            if (!isAllowedPosition(fields.position, row.position) && fields.position !== player.position) {
              throw new AdminInputError("Jāizvēlas pozīcija no saraksta.");
            }
            const upload = uploadOf.get(id);
            const photoId = upload ? await photoIdFor(writer, upload) : removePhoto ? null : undefined;
            await writer.update(teamRosters, { id }, { ...fields, photoId });
          },
          add: (data) => addToRoster(writer, { teamId, seasonId }, data),
        },
      },
    };
  }, uploads);
}

/**
 * The ticked players into another team: "Pārcelt" marks them "aizgājis" here, "Pievienot" (`keep`) leaves them here
 * too. A team of the same sport gets them in this season. Only adding may go to another sport (a football player who
 * also plays futsal): that sport has its own seasons, so they go into its current one.
 */
export async function placeTickedRows(
  teamId: number, seasonId: number, formData: FormData, afterCommit: AfterCommit,
): Promise<SaveResult<Record<Placement, number>>> {
  const keep = formData.get("keep") === "on";
  const rows = parseRowIds(formData);
  if (rows.error !== undefined) return { error: rows.error };
  const target = parseRequiredId(formData.get("targetTeamId"), keep ? "Jāizvēlas komanda, kurai pievienot." : "Jāizvēlas komanda, uz kuru pārcelt.");
  if (target.error !== undefined) return { error: target.error };

  return saveAsAdmin([], afterCommit, async (writer) => {
    const { team } = await requireTeamSeason(writer.tx, teamId, seasonId);
    const targetTeam = await requireTeam(writer.tx, target.id);
    if (targetTeam.id === team.id) throw new AdminInputError("Jāizvēlas cita komanda.");
    let targetSeasonId = seasonId;
    if (targetTeam.sportId !== team.sportId) {
      if (!keep) throw new AdminInputError("Pārcelt var tikai uz tā paša sporta veida komandu šajā sezonā.");
      const [sport] = await writer.tx.select({ currentSeasonId: sports.currentSeasonId }).from(sports).where(eq(sports.id, targetTeam.sportId));
      if (!sport?.currentSeasonId) throw new AdminInputError("Tam sporta veidam nav pašreizējās sezonas. Vispirms iestatiet to sadaļā Sezonas.");
      targetSeasonId = sport.currentSeasonId;
    }
    const ticked = await writer.tx.select().from(teamRosters).where(inArray(teamRosters.id, rows.ids));
    if (ticked.length !== rows.ids.length || ticked.some((row) => row.teamId !== teamId || row.seasonId !== seasonId)) {
      throw new AdminInputError("Atzīmētās rindas vairs nav šajā sastāvā. Atjaunojiet lapu.");
    }
    const counts: Record<Placement, number> = { added: 0, returned: 0, already: 0 };
    for (const row of ticked) {
      if (!keep) await writer.update(teamRosters, { id: row.id }, { hasLeft: true });
      counts[await placeInRoster(writer, row.playerId, targetTeam.id, targetSeasonId)] += 1;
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
