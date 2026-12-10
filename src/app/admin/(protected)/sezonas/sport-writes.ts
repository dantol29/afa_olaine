import "server-only";

import { and, eq, ne } from "drizzle-orm";

import { seasons, sports } from "@/db/schema";
import { requireSport, requireSportLinks } from "@/lib/admin-club-write";
import { AdminInputError, saveAsAdmin, type SaveResult } from "@/lib/admin-content-write";
import { requireDeletable } from "@/lib/admin-delete-blockers";
import { parseSeasonInput, parseSportInput } from "@/lib/admin-input/sports";
import { nextSeasonSortOrder } from "@/lib/rules/season";

// Saves of the Sezonas screen, kept apart from the Server Actions so tests can run them. The sport's card is the only
// place that edits the section description (the futsal page text) and picks the main team and the current season;
// both links are checked inside the write. A season keeps the sport it was created in.

type AfterCommit = () => void | Promise<void>;

/** Creates the sport (sportId null) or saves its card; the key is set only at creation. */
export async function saveSport(sportId: number | null, formData: FormData, afterCommit: AfterCommit): Promise<SaveResult<{ id: number }>> {
  const parsed = parseSportInput(formData, sportId === null);
  if (parsed.error !== undefined) return { error: parsed.error };
  const { key, ...fields } = parsed;

  return saveAsAdmin([], afterCommit, async (writer) => {
    if (sportId !== null) await requireSport(writer, sportId);
    const otherSports = await writer.tx.select({ key: sports.key, name: sports.name }).from(sports)
      .where(sportId === null ? undefined : ne(sports.id, sportId));
    if (key !== undefined && otherSports.some((sport) => sport.key === key)) {
      throw new AdminInputError("Sporta veids ar šādu atslēgu jau ir.");
    }
    if (otherSports.some((sport) => sport.name === fields.name)) throw new AdminInputError("Sporta veids ar šādu nosaukumu jau ir.");

    const { id } = sportId === null
      ? await writer.insert(sports, { ...fields, key: key!, createdAt: Date.now() })
      : await writer.update(sports, { id: sportId }, fields);
    await requireSportLinks(writer, "sport", [id]);
    return { id };
  });
}

/** Deletes a sport nothing refers to (no seasons, teams or opponents). Already gone: nothing. */
export async function deleteSport(sportId: number, afterCommit: AfterCommit): Promise<SaveResult<null>> {
  return saveAsAdmin([], afterCommit, async (writer) => {
    const [existing] = await writer.tx.select({ id: sports.id }).from(sports).where(eq(sports.id, sportId));
    if (!existing) return null;
    // A main team or a current season is always one of the sport's own teams or seasons, so they block here too.
    await requireDeletable(writer, "sport", sportId);
    await writer.remove(sports, { id: sportId });
    return null;
  });
}

/** Creates a season of `sportId` (seasonId null) or saves its name and order; its sport never changes. */
export async function saveSeason(seasonId: number | null, sportId: number | null, formData: FormData, afterCommit: AfterCommit): Promise<SaveResult<{ id: number }>> {
  const parsed = parseSeasonInput(formData);
  if (parsed.error !== undefined) return { error: parsed.error };

  return saveAsAdmin([], afterCommit, async (writer) => {
    let seasonSportId: number;
    if (seasonId === null) {
      if (sportId === null) throw new AdminInputError("Jāizvēlas sporta veids.");
      seasonSportId = (await requireSport(writer, sportId)).id;
    } else {
      const [existing] = await writer.tx.select().from(seasons).where(eq(seasons.id, seasonId));
      if (!existing) throw new AdminInputError("Sezona nav atrasta.");
      seasonSportId = existing.sportId;
    }
    const [sameName] = await writer.tx.select({ id: seasons.id }).from(seasons)
      .where(and(eq(seasons.sportId, seasonSportId), eq(seasons.name, parsed.name)));
    if (sameName && sameName.id !== seasonId) throw new AdminInputError("Šim sporta veidam jau ir sezona ar šādu nosaukumu.");

    // A new season left without an order gets the next one, as in the wizard, which would not see it otherwise.
    const sortOrder = seasonId === null && parsed.sortOrder === null
      ? nextSeasonSortOrder(await writer.tx.select({ sortOrder: seasons.sortOrder }).from(seasons).where(eq(seasons.sportId, seasonSportId)))
      : parsed.sortOrder;
    const { id } = seasonId === null
      ? await writer.insert(seasons, { ...parsed, sortOrder, sportId: seasonSportId, createdAt: Date.now() })
      : await writer.update(seasons, { id: seasonId }, parsed);
    return { id };
  });
}

/** Deletes a season nothing refers to (no rosters, championships, not the current one). Already gone: nothing. */
export async function deleteSeason(seasonId: number, afterCommit: AfterCommit): Promise<SaveResult<null>> {
  return saveAsAdmin([], afterCommit, async (writer) => {
    const [existing] = await writer.tx.select({ id: seasons.id }).from(seasons).where(eq(seasons.id, seasonId));
    if (!existing) return null;
    await requireDeletable(writer, "season", seasonId);
    await writer.remove(seasons, { id: seasonId });
    return null;
  });
}
