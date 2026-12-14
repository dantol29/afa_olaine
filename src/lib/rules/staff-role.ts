// Which role of a staff member the site shows. Roles have a display order (head coach first); roles without one follow
// the ordered ones, by name.
// - Main role: the first of all the person's positions; shown under the name in the profile and as an article author's
//   caption. No positions: no role line.
// - Role in a team: the first of the positions in that team, not the main role.
// - People of one team: by their role in the team, then those with a photo first, then by name.
import type { staffPositions, staffRoles } from "@/db/schema";
import { compareLatvian } from "@/lib/ordering";

type StaffRole = typeof staffRoles.$inferSelect;
type StaffPosition = typeof staffPositions.$inferSelect;

export type OrderedRole = Pick<StaffRole, "id" | "name" | "sortOrder">;
export type RolePosition = Pick<StaffPosition, "teamId"> & { role: OrderedRole };

export function compareRoles(a: OrderedRole, b: OrderedRole): number {
  if ((a.sortOrder === null) !== (b.sortOrder === null)) return a.sortOrder === null ? 1 : -1;
  return (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || compareLatvian(a.name, b.name) || a.id - b.id;
}

/** Positions in role order; the sort is stable, so one role in two teams keeps the input order. */
export function sortPositions<P extends RolePosition>(positions: readonly P[]): P[] {
  return [...positions].sort((a, b) => compareRoles(a.role, b.role));
}

export function mainRole(positions: readonly RolePosition[]): OrderedRole | null {
  return sortPositions(positions)[0]?.role ?? null;
}

export function teamRole(positions: readonly RolePosition[], teamId: number): OrderedRole | null {
  return mainRole(positions.filter((position) => position.teamId === teamId));
}

/** People of one team: by their role in it, then with a photo first, then by name. */
export function orderTeamStaff<T extends { name: string; role: OrderedRole; hasPhoto: boolean }>(people: readonly T[]): T[] {
  return [...people].sort(
    (a, b) => compareRoles(a.role, b.role) || Number(b.hasPhoto) - Number(a.hasPhoto) || compareLatvian(a.name, b.name),
  );
}

export const FORMER_COACH_NOTE = "Bijušais treneris";
/** For a former person whose positions do not say they coached: calling a manager "treneris" would be wrong. */
export const FORMER_STAFF_NOTE = "Vairs nav klubā";

/** The mark on the profile of a former staff member. Roles are the admin's own words, so a coach is told by the word
 *  itself ("Treneris", "Galvenais treneris", "Trenera palīgs", "Trenere"). */
export function formerStaffNote(roleNames: readonly string[]): string {
  return roleNames.some((name) => name.toLocaleLowerCase("lv").includes("trene")) ? FORMER_COACH_NOTE : FORMER_STAFF_NOTE;
}
