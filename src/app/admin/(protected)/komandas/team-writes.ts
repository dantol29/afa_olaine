import "server-only";

import { and, eq, ne } from "drizzle-orm";

import { entryTeams, sports, teamRosters, teams } from "@/db/schema";
import { requireSport, requireSportLinks, requireUnreferenced } from "@/lib/admin-club-write";
import {
  AdminInputError, photoIdFor, saveAsAdmin, storeUploads, uploadedFiles, type SaveResult, type StoredUpload,
} from "@/lib/admin-content-write";
import { parseTeamInput } from "@/lib/admin-input/teams";

// Saves of a team's card (Komandas → Pamati), kept apart from the Server Actions so tests can run them. The group
// photo is a shared `photos` row: a new upload or "Noņemt foto" only changes the team's link, so a player or person
// using the same photo keeps it and the file stays. A sport's main team stays active and in its sport; a team with
// rosters or entry links keeps its sport, because a roster's season must be of the team's sport and an entry's
// games show in the team's calendar.

type AfterCommit = () => void | Promise<void>;

const UPLOAD_FOLDER = "clubs";

/** Creates the team (teamId null) or saves its card. */
export async function saveTeam(teamId: number | null, formData: FormData, afterCommit: AfterCommit): Promise<SaveResult<{ id: number }>> {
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
  return saveAsAdmin(uploads, afterCommit, async (writer) => {
    await requireSport(writer, fields.sportId);
    const [sameName] = await writer.tx.select({ id: teams.id }).from(teams)
      .where(and(eq(teams.sportId, fields.sportId), eq(teams.name, fields.name), teamId === null ? undefined : ne(teams.id, teamId)));
    if (sameName) throw new AdminInputError("Šim sporta veidam jau ir komanda ar šādu nosaukumu.");

    // undefined leaves the link as it is; null unlinks; the photo row and its file stay either way.
    const groupPhotoId = uploads[0] ? await photoIdFor(writer, uploads[0]) : removePhoto ? null : undefined;
    let id: number;
    if (teamId === null) {
      ({ id } = await writer.insert(teams, { ...fields, groupPhotoId: groupPhotoId ?? null, createdAt: Date.now() }));
    } else {
      const [existing] = await writer.tx.select().from(teams).where(eq(teams.id, teamId));
      if (!existing) throw new AdminInputError("Komanda nav atrasta.");
      ({ id } = await writer.update(teams, { id: teamId }, { ...fields, groupPhotoId }));
      // The old sport may lose its main team to the other sport; the new one may gain an inactive team as main.
      await requireSportLinks(writer, "team", [...new Set([existing.sportId, fields.sportId])]);
      if (existing.sportId !== fields.sportId) {
        const [roster] = await writer.tx.select({ id: teamRosters.id }).from(teamRosters).where(eq(teamRosters.teamId, teamId)).limit(1);
        if (roster) throw new AdminInputError("Komandai ir sastāvi, tāpēc sporta veidu mainīt nevar.");
        const [link] = await writer.tx.select({ entryId: entryTeams.entryId }).from(entryTeams).where(eq(entryTeams.teamId, teamId)).limit(1);
        if (link) throw new AdminInputError("Komanda ir saistīta ar čempionātu pieteikumiem, tāpēc sporta veidu mainīt nevar.");
      }
    }
    return { id };
  });
}

/**
 * Deletes a team nothing refers to (rosters, positions, entries, events, articles, games through entries). A team
 * with history is marked inactive instead. Its group photo and file stay. Already gone: nothing.
 */
export async function deleteTeam(teamId: number, afterCommit: AfterCommit): Promise<SaveResult<null>> {
  return saveAsAdmin([], afterCommit, async (writer) => {
    const [existing] = await writer.tx.select({ id: teams.id }).from(teams).where(eq(teams.id, teamId));
    if (!existing) return null;
    const [mainOf] = await writer.tx.select({ name: sports.name }).from(sports).where(eq(sports.mainTeamId, teamId));
    if (mainOf) throw new AdminInputError(`Komandu nevar dzēst: tā ir sporta veida "${mainOf.name}" pamatkomanda.`);
    await requireUnreferenced(writer, teams, teamId, "Komandu", "Komandu ar vēsturi atzīmējiet kā neaktīvu.");
    await writer.remove(teams, { id: teamId });
    return null;
  });
}
