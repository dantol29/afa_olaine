import "server-only";

import { asc, count, eq } from "drizzle-orm";

import { db } from "@/db/client";
import { entryTeams, photos, players, seasons, sports, staff, staffAliases, staffPositions, staffRoles, teamRosters, teams } from "@/db/schema";
import { TEAM_SPORT_HAS_ENTRIES, TEAM_SPORT_HAS_ROSTERS, teamWithSport } from "@/lib/club-labels";
import { compareLatvian, sortByName, sortTeams } from "@/lib/ordering";
import { compareSeasonsFreshestFirst } from "@/lib/rules/player-display";
import { compareRoles, sortPositions } from "@/lib/rules/staff-role";
import { staffPlayerMismatches } from "@/lib/rules/warnings";

// What the club screens of the admin (Sezonas, Komandas, Vadība) read. The lists are small (tens of rows), so each
// screen gets them whole and the rules of order come from the shared rule modules.

export type SeasonRow = { id: number; sportId: number; name: string; sortOrder: number | null };
export type TeamOption = { id: number; name: string; sportId: number; sportName: string; isActive: boolean };

/** Every season of every sport, freshest first. */
export async function loadSeasons(): Promise<SeasonRow[]> {
  const rows = await db.select({ id: seasons.id, sportId: seasons.sportId, name: seasons.name, sortOrder: seasons.sortOrder }).from(seasons);
  return rows.sort(compareSeasonsFreshestFirst);
}

/** Sports in record order (football was created first), each with its seasons and teams. */
export async function loadSportsOverview() {
  const [sportRows, seasonRows, teamOptions] = await Promise.all([
    db.select().from(sports).orderBy(asc(sports.id)),
    loadSeasons(),
    loadTeamOptions(),
  ]);
  return sportRows.map((sport) => ({
    ...sport,
    seasons: seasonRows.filter((season) => season.sportId === sport.id),
    teams: teamOptions.filter((team) => team.sportId === sport.id),
  }));
}

/** Every team with its sport, in the club's order; inactive ones too (screens hide them unless "rādīt visus"). */
export async function loadTeamOptions(): Promise<TeamOption[]> {
  const rows = await db.select({ id: teams.id, name: teams.name, sort: teams.sort, sportId: teams.sportId, sportName: sports.name, isActive: teams.isActive })
    .from(teams)
    .innerJoin(sports, eq(sports.id, teams.sportId));
  return sortTeams(rows).map((team) => ({ id: team.id, name: team.name, sportId: team.sportId, sportName: team.sportName, isActive: team.isActive }));
}

/** The team list: every team with its sport and whether it is its sport's main team. */
export async function loadTeamList() {
  const [rows, sportRows] = await Promise.all([
    db.select().from(teams),
    db.select({ id: sports.id, name: sports.name, mainTeamId: sports.mainTeamId }).from(sports).orderBy(asc(sports.id)),
  ]);
  const sorted = sortTeams(rows);
  return sportRows.map((sport) => ({
    sport,
    teams: sorted.filter((team) => team.sportId === sport.id).map((team) => ({ ...team, isMain: sport.mainTeamId === team.id })),
  }));
}

export async function loadTeamCard(teamId: number) {
  const [team] = await db.select({
    id: teams.id, name: teams.name, sportId: teams.sportId, gender: teams.gender, sort: teams.sort, isActive: teams.isActive,
    groupPhotoId: teams.groupPhotoId, groupPhotoUrl: photos.url, sportName: sports.name, mainTeamId: sports.mainTeamId,
  })
    .from(teams)
    .innerJoin(sports, eq(sports.id, teams.sportId))
    .leftJoin(photos, eq(photos.id, teams.groupPhotoId))
    .where(eq(teams.id, teamId));
  if (!team) return null;
  const { mainTeamId, ...rest } = team;
  const [[roster], [link]] = await Promise.all([
    db.select({ id: teamRosters.id }).from(teamRosters).where(eq(teamRosters.teamId, teamId)).limit(1),
    db.select({ entryId: entryTeams.entryId }).from(entryTeams).where(eq(entryTeams.teamId, teamId)).limit(1),
  ]);
  // Why the sport cannot change: the same rule the save applies.
  const sportLock = roster ? TEAM_SPORT_HAS_ROSTERS : link ? TEAM_SPORT_HAS_ENTRIES : null;
  return { ...rest, isMain: mainTeamId === team.id, sportLock };
}

/** Positions held in one team: person and role, in role order. */
export async function loadTeamPositions(teamId: number) {
  const rows = await db.select({
    id: staffPositions.id, teamId: staffPositions.teamId, staffId: staff.id, staffName: staff.name, isVisible: staff.isVisible,
    role: { id: staffRoles.id, name: staffRoles.name, sortOrder: staffRoles.sortOrder },
  })
    .from(staffPositions)
    .innerJoin(staff, eq(staff.id, staffPositions.staffId))
    .innerJoin(staffRoles, eq(staffRoles.id, staffPositions.roleId))
    .where(eq(staffPositions.teamId, teamId));
  return [...rows].sort((a, b) => compareRoles(a.role, b.role) || compareLatvian(a.staffName, b.staffName));
}

export async function loadSportOptions() {
  return db.select({ id: sports.id, name: sports.name }).from(sports).orderBy(asc(sports.id));
}

/** Roles in display order, with how many positions use each (a used role cannot be deleted). */
export async function loadRoles() {
  const [roles, usage] = await Promise.all([
    db.select().from(staffRoles),
    db.select({ roleId: staffPositions.roleId, value: count() }).from(staffPositions).groupBy(staffPositions.roleId),
  ]);
  return roles.sort(compareRoles).map((role) => ({ ...role, positions: usage.find((row) => row.roleId === role.id)?.value ?? 0 }));
}

/** The two tabs of Vadība, also the one not open. */
export async function countStaffTabs(): Promise<{ cilveki: number; lomas: number }> {
  const [cilveki, lomas] = await Promise.all([db.$count(staff), db.$count(staffRoles)]);
  return { cilveki, lomas };
}

/** Staff by name, each with photo and positions ("U15 — Galvenais treneris", "Klubs — …") in role order. */
export async function loadStaffList() {
  const [people, positions] = await Promise.all([
    db.select({ id: staff.id, name: staff.name, status: staff.status, isVisible: staff.isVisible, photoUrl: photos.url })
      .from(staff)
      .leftJoin(photos, eq(photos.id, staff.photoId)),
    loadPositions(),
  ]);
  return sortByName(people, (person) => person.name).map((person) => ({
    ...person,
    positions: positions.filter((position) => position.staffId === person.id),
  }));
}

/** Team names as the admin's club screens show them, always with the sport ("1. līga (Futzāls)"). */
export async function loadTeamLabels(): Promise<Map<number, string>> {
  const rows = await db.select({ id: teams.id, name: teams.name, sportName: sports.name })
    .from(teams)
    .innerJoin(sports, eq(sports.id, teams.sportId));
  return new Map(rows.map((row) => [row.id, teamWithSport(row.name, row.sportName)]));
}

/** Positions with the team's label; a position without a team ("Klubs") has none. */
async function loadPositions(staffId?: number) {
  const [rows, labels] = await Promise.all([
    db.select({
      id: staffPositions.id, staffId: staffPositions.staffId, teamId: staffPositions.teamId,
      teamIsActive: teams.isActive, role: { id: staffRoles.id, name: staffRoles.name, sortOrder: staffRoles.sortOrder },
    })
      .from(staffPositions)
      .innerJoin(staffRoles, eq(staffRoles.id, staffPositions.roleId))
      .leftJoin(teams, eq(teams.id, staffPositions.teamId))
      .where(staffId === undefined ? undefined : eq(staffPositions.staffId, staffId)),
    loadTeamLabels(),
  ]);
  return sortPositions(rows).map((row) => ({ ...row, teamLabel: row.teamId === null ? null : labels.get(row.teamId) ?? null }));
}

export async function loadStaffCard(staffId: number) {
  const [person] = await db.select({
    id: staff.id, name: staff.name, birthdate: staff.birthdate, photoId: staff.photoId, photoUrl: photos.url,
    description: staff.description, status: staff.status, isVisible: staff.isVisible, playerId: staff.playerId,
  })
    .from(staff)
    .leftJoin(photos, eq(photos.id, staff.photoId))
    .where(eq(staff.id, staffId));
  if (!person) return null;
  const [positions, aliases, linkedPlayer] = await Promise.all([
    loadPositions(staffId),
    db.select().from(staffAliases).where(eq(staffAliases.ownerId, staffId)).orderBy(asc(staffAliases.id)),
    person.playerId === null
      ? Promise.resolve(undefined)
      : db.select({ id: players.id, name: players.name, birthdate: players.birthdate }).from(players).where(eq(players.id, person.playerId)).then((rows) => rows[0]),
  ]);
  const [mismatch] = linkedPlayer ? staffPlayerMismatches([person], [linkedPlayer]) : [];
  return {
    ...person,
    positions,
    aliases,
    linkedPlayer: linkedPlayer ?? null,
    playerMismatch: mismatch ? { nameDiffers: mismatch.nameDiffers, birthdateDiffers: mismatch.birthdateDiffers } : null,
  };
}

/** Players the "tas pats spēlētājs" search offers, with birthdates to tell namesakes apart and who is already linked. */
export async function loadPlayerChoices() {
  const [rows, links] = await Promise.all([
    db.select({ id: players.id, name: players.name, birthdate: players.birthdate }).from(players),
    db.select({ staffId: staff.id, playerId: staff.playerId }).from(staff),
  ]);
  return sortByName(rows, (row) => row.name).map((row) => ({
    ...row,
    linkedStaffId: links.find((link) => link.playerId === row.id)?.staffId ?? null,
  }));
}
