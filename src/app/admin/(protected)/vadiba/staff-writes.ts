import "server-only";

import { and, eq, isNull, ne } from "drizzle-orm";

import { players, staff, staffAliases, staffPositions, staffRoles, teams } from "@/db/schema";
import { requireUnreferenced } from "@/lib/admin-club-write";
import {
  AdminInputError, photoIdFor, saveAsAdmin, storeUploads, uploadedFiles, type SaveResult, type StoredUpload,
} from "@/lib/admin-content-write";
import { parseAliasInput, parsePositionInput, parseRoleInput, parseStaffInput } from "@/lib/admin-input/staff";
import { compareRoles } from "@/lib/rules/staff-role";
import type { AuditWriter } from "@/lib/write/audit-write";

// Saves of the Vadība screen, kept apart from the Server Actions so tests can run them: a person's card, their
// positions (role + team, or the whole club) and name variants, and the roles. The photo is a shared `photos` row:
// a new upload or "Noņemt foto" only changes this person's link, the file stays. "Also a player" links one player to
// at most one person; a different name or birthdate is only a hint, never corrected here.

type AfterCommit = () => void | Promise<void>;

const UPLOAD_FOLDER = "coaches";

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
export async function saveStaff(staffId: number | null, formData: FormData, afterCommit: AfterCommit): Promise<SaveResult<{ id: number }>> {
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
  return saveAsAdmin(uploads, afterCommit, async (writer) => {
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
export async function deleteStaff(staffId: number, afterCommit: AfterCommit): Promise<SaveResult<null>> {
  return saveAsAdmin([], afterCommit, async (writer) => {
    const [existing] = await writer.tx.select({ id: staff.id }).from(staff).where(eq(staff.id, staffId));
    if (!existing) return null;
    await requireUnreferenced(writer, staff, staffId, "Cilvēku", "Cilvēku ar vēsturi atzīmējiet kā bijušo vai paslēpiet.");
    await writer.remove(staff, { id: staffId });
    return null;
  });
}

/** Adds a position: a role in a team or, without a team, in the whole club. The same one twice is refused. */
export async function addPosition(staffId: number, formData: FormData, afterCommit: AfterCommit): Promise<SaveResult<{ id: number }>> {
  const parsed = parsePositionInput(formData);
  if (parsed.error !== undefined) return { error: parsed.error };

  return saveAsAdmin([], afterCommit, async (writer) => {
    await requireStaff(writer, staffId);
    const [role] = await writer.tx.select({ id: staffRoles.id }).from(staffRoles).where(eq(staffRoles.id, parsed.roleId));
    if (!role) throw new AdminInputError("Izvēlētā loma vairs nav atrodama.");
    if (parsed.teamId !== null) {
      const [team] = await writer.tx.select({ id: teams.id }).from(teams).where(eq(teams.id, parsed.teamId));
      if (!team) throw new AdminInputError("Izvēlētā komanda vairs nav atrodama.");
    }
    const [same] = await writer.tx.select({ id: staffPositions.id }).from(staffPositions).where(and(
      eq(staffPositions.staffId, staffId),
      eq(staffPositions.roleId, parsed.roleId),
      parsed.teamId === null ? isNull(staffPositions.teamId) : eq(staffPositions.teamId, parsed.teamId),
    ));
    if (same) throw new AdminInputError("Šāds amats šim cilvēkam jau ir.");
    const { id } = await writer.insert(staffPositions, { staffId, ...parsed, createdAt: Date.now() });
    return { id };
  });
}

export async function deletePosition(positionId: number, afterCommit: AfterCommit): Promise<SaveResult<null>> {
  return saveAsAdmin([], afterCommit, async (writer) => {
    const [existing] = await writer.tx.select({ id: staffPositions.id }).from(staffPositions).where(eq(staffPositions.id, positionId));
    if (existing) await writer.remove(staffPositions, { id: positionId });
    return null;
  });
}

/** Adds a name variant or a source number. A number belongs to one person of its source type. */
export async function addAlias(staffId: number, formData: FormData, afterCommit: AfterCommit): Promise<SaveResult<{ id: number }>> {
  const parsed = parseAliasInput(formData);
  if (parsed.error !== undefined) return { error: parsed.error };

  return saveAsAdmin([], afterCommit, async (writer) => {
    await requireStaff(writer, staffId);
    const sameValue = and(
      eq(staffAliases.kind, parsed.kind),
      eq(staffAliases.value, parsed.value),
      parsed.sourceType === null ? isNull(staffAliases.sourceType) : eq(staffAliases.sourceType, parsed.sourceType),
    );
    const [same] = await writer.tx.select({ ownerId: staffAliases.ownerId }).from(staffAliases)
      .where(parsed.kind === "external_id" ? sameValue : and(sameValue, eq(staffAliases.ownerId, staffId)));
    if (same) {
      throw new AdminInputError(same.ownerId === staffId ? "Šāds variants jau ir." : "Šis avota numurs jau piesaistīts citam cilvēkam.");
    }
    const { id } = await writer.insert(staffAliases, { ownerId: staffId, ...parsed, createdAt: Date.now() });
    return { id };
  });
}

/** Removes a wrong variant (the place to fix a mistaken match). */
export async function deleteAlias(aliasId: number, afterCommit: AfterCommit): Promise<SaveResult<null>> {
  return saveAsAdmin([], afterCommit, async (writer) => {
    const [existing] = await writer.tx.select({ id: staffAliases.id }).from(staffAliases).where(eq(staffAliases.id, aliasId));
    if (existing) await writer.remove(staffAliases, { id: aliasId });
    return null;
  });
}

/** Creates a role (roleId null) or saves its name and order. Role names are unique. */
export async function saveRole(roleId: number | null, formData: FormData, afterCommit: AfterCommit): Promise<SaveResult<{ id: number }>> {
  const parsed = parseRoleInput(formData);
  if (parsed.error !== undefined) return { error: parsed.error };

  return saveAsAdmin([], afterCommit, async (writer) => {
    const [sameName] = await writer.tx.select({ id: staffRoles.id }).from(staffRoles).where(eq(staffRoles.name, parsed.name));
    if (sameName && sameName.id !== roleId) throw new AdminInputError("Loma ar šādu nosaukumu jau ir.");
    if (roleId === null) return { id: (await writer.insert(staffRoles, { ...parsed, createdAt: Date.now() })).id };
    const [existing] = await writer.tx.select({ id: staffRoles.id }).from(staffRoles).where(eq(staffRoles.id, roleId));
    if (!existing) throw new AdminInputError("Loma nav atrasta.");
    return { id: (await writer.update(staffRoles, { id: roleId }, parsed)).id };
  });
}

/** Deletes a role no position uses. Already gone: nothing. */
export async function deleteRole(roleId: number, afterCommit: AfterCommit): Promise<SaveResult<null>> {
  return saveAsAdmin([], afterCommit, async (writer) => {
    const [existing] = await writer.tx.select({ id: staffRoles.id }).from(staffRoles).where(eq(staffRoles.id, roleId));
    if (!existing) return null;
    await requireUnreferenced(writer, staffRoles, roleId, "Lomu", "Vispirms noņemiet amatus ar šo lomu.");
    await writer.remove(staffRoles, { id: roleId });
    return null;
  });
}

/**
 * Moves a role one place up or down in the display order. The order shown is the rule's order (roles without a
 * number last, by name), so after a move every role gets its place number 1, 2, 3…; only changed numbers are written.
 */
export async function moveRole(roleId: number, direction: "up" | "down", afterCommit: AfterCommit): Promise<SaveResult<null>> {
  return saveAsAdmin([], afterCommit, async (writer) => {
    const roles = (await writer.tx.select().from(staffRoles)).sort(compareRoles);
    const index = roles.findIndex((role) => role.id === roleId);
    const target = index + (direction === "up" ? -1 : 1);
    if (index < 0 || target < 0 || target >= roles.length) return null;
    [roles[index], roles[target]] = [roles[target], roles[index]];
    for (const [position, role] of roles.entries()) {
      if (role.sortOrder !== position + 1) await writer.update(staffRoles, { id: role.id }, { sortOrder: position + 1 });
    }
    return null;
  });
}
