import "server-only";

import { and, eq, isNull, ne } from "drizzle-orm";

import { players, staff, staffAliases, staffPositions, staffRoles, teams } from "@/db/schema";
import { type BatchSaveResult, saveBatch } from "@/lib/admin-batch";
import { insertPersonAlias } from "@/lib/admin-club-write";
import {
  AdminInputError, photoIdFor, saveAsAdmin, storeUploads, uploadedFiles, type SaveResult, type StoredUpload,
} from "@/lib/admin-content-write";
import { requireDeletable } from "@/lib/admin-delete-blockers";
import { parseAliasInput } from "@/lib/admin-input/aliases";
import { parseOptionalInteger } from "@/lib/admin-input/sports";
import { parsePositionInput, parseRoleInput, parseStaffInput } from "@/lib/admin-input/staff";
import { versionOf } from "@/lib/preview/version";
import type { AdminWrite, AuditWriter } from "@/lib/write/audit-write";

// Saves of the Vadība screen, kept apart from the Server Actions so tests can run them: a person's card, their
// positions (role + team, or the whole club) and name variants, and the roles. The photo is a shared `photos` row:
// a new upload or "Noņemt foto" only changes this person's link, the file stays. "Also a player" links one player to
// at most one person; a different name or birthdate is only a hint, never corrected here.

const UPLOAD_FOLDER = "coaches";

/** The person's positions in one team, or in the whole club (teamId null). */
function positionsInScope(writer: AuditWriter, staffId: number, teamId: number | null) {
  return writer.tx.select({ id: staffPositions.id, roleId: staffPositions.roleId }).from(staffPositions).where(and(
    eq(staffPositions.staffId, staffId),
    teamId === null ? isNull(staffPositions.teamId) : eq(staffPositions.teamId, teamId),
  ));
}

async function requireStaff(writer: AuditWriter, staffId: number) {
  const [person] = await writer.tx.select().from(staff).where(eq(staff.id, staffId));
  if (!person) throw new AdminInputError("Cilvēks nav atrasts.");
  return person;
}

/** The player picked as "tas pats spēlētājs" exists and is not already another person's. */
async function requirePlayerLink(writer: AuditWriter, staffId: number | null, playerId: number) {
  const [player] = await writer.tx.select({ id: players.id }).from(players).where(eq(players.id, playerId));
  if (!player) throw new AdminInputError("Izvēlētais spēlētājs vairs nav atrodams.");
  const [taken] = await writer.tx.select({ id: staff.id, name: staff.name }).from(staff)
    .where(and(eq(staff.playerId, playerId), staffId === null ? undefined : ne(staff.id, staffId)));
  if (taken) throw new AdminInputError(`Šis spēlētājs jau ir saistīts ar citu vadības cilvēku (${taken.name}).`);
}

/** Creates the person (staffId null) or saves their card. */
export async function saveStaff(staffId: number | null, formData: FormData, by: AdminWrite): Promise<SaveResult<{ id: number }>> {
  const parsed = parseStaffInput(formData);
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
    if (staffId !== null) await requireStaff(writer, staffId);
    if (fields.playerId !== null) await requirePlayerLink(writer, staffId, fields.playerId);
    // undefined leaves the link as it is; null unlinks; the photo row and its file stay either way.
    const photoId = uploads[0] ? await photoIdFor(writer, uploads[0]) : removePhoto ? null : undefined;
    const { id } = staffId === null
      ? await writer.insert(staff, { ...fields, photoId: photoId ?? null, createdAt: Date.now() })
      : await writer.update(staff, { id: staffId }, { ...fields, photoId });
    return { id };
  });
}

/**
 * Deletes a person nothing refers to (game protocols, article authors); their positions and name variants go with
 * them, each journaled. Their photo and its file stay. Already gone: nothing.
 */
export async function deleteStaff(staffId: number, by: AdminWrite): Promise<SaveResult<null>> {
  return saveAsAdmin([], by, async (writer) => {
    const [existing] = await writer.tx.select({ id: staff.id }).from(staff).where(eq(staff.id, staffId));
    if (!existing) return null;
    await requireDeletable(writer, "staff", staffId);
    await writer.remove(staff, { id: staffId });
    return null;
  });
}

const SAME_POSITION_MESSAGE = "Šāds amats šim cilvēkam jau ir.";
const TEAM_TAKEN_MESSAGE = "Šim cilvēkam šajā komandā jau ir loma: vienā komandā ir viena loma. Mainiet to tabulas rindā.";

async function requireRole(writer: AuditWriter, roleId: number) {
  const [role] = await writer.tx.select({ id: staffRoles.id }).from(staffRoles).where(eq(staffRoles.id, roleId));
  if (!role) throw new AdminInputError("Izvēlētā loma vairs nav atrodama.");
}

function readPosition(formData: FormData) {
  const parsed = parsePositionInput(formData);
  if (parsed.error !== undefined) throw new AdminInputError(parsed.error);
  return parsed;
}

/**
 * A position: a role in a team or, without a team, in the whole club. A person holds one role in a team (the role
 * is changed in its row); posts of the whole club may be several, each once.
 */
async function insertPosition(writer: AuditWriter, staffId: number, formData: FormData): Promise<number> {
  const parsed = readPosition(formData);
  await requireRole(writer, parsed.roleId);
  if (parsed.teamId !== null) {
    const [team] = await writer.tx.select({ id: teams.id }).from(teams).where(eq(teams.id, parsed.teamId));
    if (!team) throw new AdminInputError("Izvēlētā komanda vairs nav atrodama.");
  }
  const inScope = await positionsInScope(writer, staffId, parsed.teamId);
  if (inScope.some((position) => position.roleId === parsed.roleId)) throw new AdminInputError(SAME_POSITION_MESSAGE);
  if (parsed.teamId !== null && inScope.length > 0) throw new AdminInputError(TEAM_TAKEN_MESSAGE);
  return (await writer.insert(staffPositions, { staffId, roleId: parsed.roleId, teamId: parsed.teamId, createdAt: Date.now() })).id;
}

/** Another role for an existing position; the team stays. */
async function changePositionRole(writer: AuditWriter, positionId: number, formData: FormData) {
  const { roleId } = readPosition(formData);
  const [position] = await writer.tx.select().from(staffPositions).where(eq(staffPositions.id, positionId));
  if (!position) throw new AdminInputError("Amats nav atrasts.");
  await requireRole(writer, roleId);
  const inScope = await positionsInScope(writer, position.staffId, position.teamId);
  if (inScope.some((other) => other.id !== positionId && other.roleId === roleId)) throw new AdminInputError(SAME_POSITION_MESSAGE);
  await writer.update(staffPositions, { id: positionId }, { roleId });
}

/** What the Amati tab shows of a position and may change. */
export const positionVersion = (row: { roleId: number; teamId: number | null }) => versionOf([row.roleId, row.teamId]);

/** "Saglabāt izmaiņas" of a person's Amati tab (row kind "p"). */
export function savePositionChanges(staffId: number, formData: FormData, by: AdminWrite): Promise<BatchSaveResult> {
  return saveBatch(formData, ["p"], by, async (writer) => {
    await requireStaff(writer, staffId);
    return {
      rows: {
        p: {
          readVersion: async (id) => {
            const [row] = await writer.tx.select().from(staffPositions).where(and(eq(staffPositions.id, id), eq(staffPositions.staffId, staffId)));
            return row ? positionVersion(row) : null;
          },
          remove: (id) => writer.remove(staffPositions, { id }),
          update: (id, data) => changePositionRole(writer, id, data),
          add: (data) => insertPosition(writer, staffId, data),
        },
      },
    };
  });
}

/** Adds a name variant or a source number. A number belongs to one person of its source type. */
export async function addAlias(staffId: number, formData: FormData, by: AdminWrite): Promise<SaveResult<{ id: number }>> {
  const parsed = parseAliasInput(formData);
  if (parsed.error !== undefined) return { error: parsed.error };

  return saveAsAdmin([], by, async (writer) => {
    await requireStaff(writer, staffId);
    return insertPersonAlias(writer, staffAliases, staffId, parsed, "Šis avota numurs jau piesaistīts citam cilvēkam.");
  });
}

/** Removes a wrong variant (the place to fix a mistaken match). */
export async function deleteAlias(aliasId: number, by: AdminWrite): Promise<SaveResult<null>> {
  return saveAsAdmin([], by, async (writer) => {
    const [existing] = await writer.tx.select({ id: staffAliases.id }).from(staffAliases).where(eq(staffAliases.id, aliasId));
    if (existing) await writer.remove(staffAliases, { id: aliasId });
    return null;
  });
}

const SAME_NAME_MESSAGE = "Loma ar šādu nosaukumu jau ir. Ja divas lomas mainās nosaukumiem, saglabājiet to divās reizēs.";

/** Creates a role (roleId null), last in the order, or saves its name; the arrows set the order. Names are unique. */
async function writeRole(writer: AuditWriter, roleId: number | null, formData: FormData): Promise<number> {
  const parsed = parseRoleInput(formData);
  if (parsed.error !== undefined) throw new AdminInputError(parsed.error);
  const [sameName] = await writer.tx.select({ id: staffRoles.id }).from(staffRoles).where(eq(staffRoles.name, parsed.name));
  if (sameName && sameName.id !== roleId) throw new AdminInputError(SAME_NAME_MESSAGE);
  if (roleId !== null) return (await writer.update(staffRoles, { id: roleId }, { name: parsed.name })).id;
  const places = (await writer.tx.select({ sortOrder: staffRoles.sortOrder }).from(staffRoles)).map((role) => role.sortOrder ?? 0);
  return (await writer.insert(staffRoles, { name: parsed.name, sortOrder: Math.max(0, ...places) + 1, createdAt: Date.now() })).id;
}

/** What the Lomas tab shows of a role and may change. */
export const roleVersion = (row: { name: string; sortOrder: number | null }) => versionOf([row.name, row.sortOrder]);

/**
 * "Saglabāt izmaiņas" of Vadība → Lomas (row kind "r"). A role that only moved arrives with its number alone; the
 * arrows number the roles 1, 2, 3… in the shown order. While they are not used, the number field says "kept" and the
 * stored number stays. A role used by positions is not deleted.
 */
export function saveRoleChanges(formData: FormData, by: AdminWrite): Promise<BatchSaveResult> {
  return saveBatch(formData, ["r"], by, async (writer) => ({
    readOrder: () => writer.tx.select({ id: staffRoles.id, place: staffRoles.sortOrder }).from(staffRoles),
    rows: {
      r: {
        readVersion: async (id) => {
          const [row] = await writer.tx.select().from(staffRoles).where(eq(staffRoles.id, id));
          return row ? roleVersion(row) : null;
        },
        remove: async (id) => {
          await requireDeletable(writer, "role", id);
          await writer.remove(staffRoles, { id });
        },
        update: async (id, data) => {
          if (data.has("name")) await writeRole(writer, id, data);
          const place = data.get("sortOrder");
          if (place === null || place === "kept") return;
          const sortOrder = parseOptionalInteger(place);
          if (sortOrder === "invalid" || sortOrder === null) throw new AdminInputError("Nederīgi dati. Pārlādējiet lapu.");
          await writer.update(staffRoles, { id }, { sortOrder });
        },
        add: (data) => writeRole(writer, null, data),
      },
    },
  }));
}
