import "server-only";

import { and, eq, ne } from "drizzle-orm";

import { entryTeams, teamRosters, teams } from "@/db/schema";
import { requireSport, requireSportLinks } from "@/lib/admin-club-write";
import {
  AdminInputError, photoIdFor, saveAsAdmin, storeUploads, uploadedFiles, type SaveResult, type StoredUpload,
} from "@/lib/admin-content-write";
import { requireDeletable } from "@/lib/admin-delete-blockers";
import { parseTeamInput } from "@/lib/admin-input/teams";
import { type OrderCircle, saveListOrder } from "@/lib/admin-list-order";
import { TEAM_SPORT_HAS_ENTRIES, TEAM_SPORT_HAS_ROSTERS } from "@/lib/club-labels";
import { sortTeams } from "@/lib/ordering";
import type { AdminWrite } from "@/lib/write/audit-write";
import type { Executor } from "@/lib/write/table-keys";

// Saves of a team's card (Komandas → Pamati), kept apart from the Server Actions so tests can run them. The group
// photo is a shared `photos` row: a new upload or "Noņemt foto" only changes the team's link, so a player or person
// using the same photo keeps it and the file stays. A sport's main team stays active and in its sport; a team with
// rosters or entry links keeps its sport, because a roster's season must be of the team's sport and an entry's
// games show in the team's calendar.

const UPLOAD_FOLDER = "clubs";

/** Creates the team (teamId null), last in the order, or saves its card; the arrows of Komandas set the order. */
export async function saveTeam(teamId: number | null, formData: FormData, by: AdminWrite): Promise<SaveResult<{ id: number }>> {
  const parsed = parseTeamInput(formData);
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
    await requireSport(writer, fields.sportId);
    const [sameName] = await writer.tx.select({ id: teams.id }).from(teams)
      .where(and(eq(teams.sportId, fields.sportId), eq(teams.name, fields.name), teamId === null ? undefined : ne(teams.id, teamId)));
    if (sameName) throw new AdminInputError("Šim sporta veidam jau ir komanda ar šādu nosaukumu.");

    // undefined leaves the link as it is; null unlinks; the photo row and its file stay either way.
    const groupPhotoId = uploads[0] ? await photoIdFor(writer, uploads[0]) : removePhoto ? null : undefined;
    let id: number;
    if (teamId === null) {
      const places = (await writer.tx.select({ sort: teams.sort }).from(teams)).map((row) => row.sort);
      const sort = places.length === 0 ? 0 : Math.max(...places) + 1;
      ({ id } = await writer.insert(teams, { ...fields, sort, groupPhotoId: groupPhotoId ?? null, createdAt: Date.now() }));
    } else {
      const [existing] = await writer.tx.select().from(teams).where(eq(teams.id, teamId));
      if (!existing) throw new AdminInputError("Komanda nav atrasta.");
      ({ id } = await writer.update(teams, { id: teamId }, { ...fields, groupPhotoId }));
      // The old sport may lose its main team to the other sport; the new one may gain an inactive team as main.
      await requireSportLinks(writer, "team", [...new Set([existing.sportId, fields.sportId])]);
      if (existing.sportId !== fields.sportId) {
        const [roster] = await writer.tx.select({ id: teamRosters.id }).from(teamRosters).where(eq(teamRosters.teamId, teamId)).limit(1);
        if (roster) throw new AdminInputError(TEAM_SPORT_HAS_ROSTERS);
        const [link] = await writer.tx.select({ entryId: entryTeams.entryId }).from(entryTeams).where(eq(entryTeams.teamId, teamId)).limit(1);
        if (link) throw new AdminInputError(TEAM_SPORT_HAS_ENTRIES);
      }
    }
    return { id };
  });
}

/**
 * Deletes a team nothing refers to (rosters, positions, entries, events, articles, games through entries). A team
 * with history is marked inactive instead. Its group photo and file stay. Already gone: nothing.
 */
export async function deleteTeam(teamId: number, by: AdminWrite): Promise<SaveResult<null>> {
  return saveAsAdmin([], by, async (writer) => {
    const [existing] = await writer.tx.select({ id: teams.id }).from(teams).where(eq(teams.id, teamId));
    if (!existing) return null;
    await requireDeletable(writer, "team", teamId);
    await writer.remove(teams, { id: teamId });
    return null;
  });
}

/** All teams are numbered together; each sport's list, with or without the inactive ones, is moved within. */
export async function readTeamCircles(executor: Executor, showAll: boolean): Promise<OrderCircle[]> {
  const rows = sortTeams(await executor.select({ id: teams.id, sportId: teams.sportId, sort: teams.sort, isActive: teams.isActive }).from(teams));
  const shown = rows.filter((row) => showAll || row.isActive);
  const groups = Object.fromEntries([...new Set(shown.map((row) => row.sportId))].map((sportId) =>
    [`t${sportId}`, shown.filter((row) => row.sportId === sportId).map((row) => row.id)]));
  return [{ rows: rows.map((row) => ({ id: row.id, place: row.sort })), groups }];
}

/** "Saglabāt izmaiņas" of the arrows on Komandas; "visi" says the inactive teams were shown. */
export function saveTeamOrder(formData: FormData, by: AdminWrite) {
  const showAll = formData.get("visi") === "1";
  return saveListOrder({
    formData, by, numbering: "fromZero", read: (executor) => readTeamCircles(executor, showAll),
    write: (writer, id, sort) => writer.update(teams, { id }, { sort }),
  });
}
