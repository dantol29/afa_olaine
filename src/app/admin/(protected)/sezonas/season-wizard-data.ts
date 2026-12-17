import "server-only";

import { and, eq, inArray } from "drizzle-orm";

import { db } from "@/db/client";
import { players, seasons, sports, teamRosters, teams } from "@/db/schema";
import { rosterSeasonChoices } from "@/lib/admin-roster-seasons";
import { compareLatvian, sortTeams } from "@/lib/ordering";

import { emptyTeamNames } from "./season-wizard-writes";

// What the "Jauna sezona" screen reads: the sport's teams, the players of the current season's rosters by team, and
// the draft seasons that wait to become current.

export type WizardTeam = { id: number; name: string; isActive: boolean };
export type WizardPlayerRow = { rowId: number; teamId: number; playerName: string; birthdate: string; birthYear: number };
export type WizardDraft = { id: number; name: string; emptyTeams: string[] };

export type WizardSetup = {
  sportId: number;
  sportName: string;
  currentSeasonName: string | null;
  teams: WizardTeam[];
  rows: WizardPlayerRow[];
  drafts: WizardDraft[];
};

export async function loadWizardSetup(sportId: number): Promise<WizardSetup | null> {
  const [sport] = await db.select().from(sports).where(eq(sports.id, sportId));
  if (!sport) return null;
  const [seasonRows, teamRows] = await Promise.all([
    db.select({ id: seasons.id, name: seasons.name, sortOrder: seasons.sortOrder }).from(seasons).where(eq(seasons.sportId, sport.id)),
    db.select().from(teams).where(eq(teams.sportId, sport.id)),
  ]);
  const sortedTeams = sortTeams(teamRows);
  const activeIds = sortedTeams.filter((team) => team.isActive).map((team) => team.id);

  let rows: WizardPlayerRow[] = [];
  if (sport.currentSeasonId !== null && activeIds.length > 0) {
    const found = await db.select({ rowId: teamRosters.id, teamId: teamRosters.teamId, playerName: players.name, birthdate: players.birthdate }).from(teamRosters)
      .innerJoin(players, eq(players.id, teamRosters.playerId))
      .where(and(inArray(teamRosters.teamId, activeIds), eq(teamRosters.seasonId, sport.currentSeasonId), eq(teamRosters.hasLeft, false)));
    rows = found
      .map((row) => ({ ...row, birthYear: Number(row.birthdate.slice(0, 4)) }))
      .sort((a, b) => compareLatvian(a.playerName, b.playerName) || a.rowId - b.rowId);
  }

  const drafts = rosterSeasonChoices(seasonRows, sport.currentSeasonId).filter((season) => season.isDraft);
  return {
    sportId: sport.id,
    sportName: sport.name,
    currentSeasonName: seasonRows.find((season) => season.id === sport.currentSeasonId)?.name ?? null,
    teams: sortedTeams.map((team) => ({ id: team.id, name: team.name, isActive: team.isActive })),
    rows,
    drafts: await Promise.all(drafts.map(async (draft) => ({ id: draft.id, name: draft.name, emptyTeams: await emptyTeamNames(db, sport.id, draft.id) }))),
  };
}
