import "server-only";

import { and, eq, inArray } from "drizzle-orm";

import { db } from "@/db/client";
import { players, seasons, sports, teamRosters, teams } from "@/db/schema";
import { requireSport, requireSportLinks } from "@/lib/admin-club-write";
import { AdminInputError, saveAsAdmin, type SaveResult } from "@/lib/admin-content-write";
import { rosterSeasonChoices } from "@/lib/admin-roster-seasons";
import { BROKEN_WIZARD_INPUT, parseWizardInput, parseWizardSubmission, type WizardInput } from "@/lib/admin-input/season-wizard";
import { compareLatvian, sortTeams } from "@/lib/ordering";
import { versionOf } from "@/lib/preview/version";
import type { Executor } from "@/lib/write/table-keys";

import { placeInRoster, type RosterFields } from "../komandas/roster-writes";

// The "Jauna sezona" wizard, kept apart from the Server Actions so tests can run it. It carries the rosters of the
// sport's current season into a new or an existing draft season by the club's rule: a player who stays in the same
// team keeps number, position and photo; one who goes to another team starts empty (the admin fills the row from the
// profile later). Rows of the current season are only read. The plan is built from the database both for "Pārbaudīt"
// and again inside the saving transaction; a different version means the screen is outdated and nothing is written.

type AfterCommit = () => void | Promise<void>;

/** What saving does to one player in one target team. */
/** A row the admin marked "aizgājis" in the draft stays so: a repeat run does not bring the player back. */
export type WizardOutcome = "create" | "exists" | "left";

export type WizardLine = {
  /** The row of the current season the player goes from (the same team's row when several teams send the player). */
  rowId: number;
  playerId: number;
  playerName: string;
  fromTeamNames: string[];
  targetTeamId: number;
  targetTeamName: string;
  outcome: WizardOutcome;
  /** What the new row starts with: the same team's number, position and photo, or null for an empty row. */
  carried: RosterFields | null;
  /** Set when the player is not an active, visible player of the club; the admin decides whether to carry them. */
  warning: string | null;
};

export type WizardPlan = {
  season: { id: number | null; name: string; sortOrder: number | null; isNew: boolean };
  lines: WizardLine[];
  /** Rows of the current season sent nowhere. */
  skipped: number;
  counts: Record<WizardOutcome, number>;
  version: string;
};

export type WizardSaved = { seasonId: number; seasonName: string; counts: Record<WizardOutcome, number> };

export const NO_CURRENT_SEASON_MESSAGE = "Vispirms izvēlieties pašreizējo sezonu: nav, no kuras pārnest sastāvus.";
export const OUTDATED_PLAN_MESSAGE = "Dati ir mainījušies kopš pārbaudes. Pārbaudiet plānu vēlreiz.";
const OUTDATED_ROWS_MESSAGE = "Pašreizējās sezonas sastāvs ir mainījies. Atjaunojiet lapu un pārbaudiet vēlreiz.";
/** The first order number when no season of the sport has one. */
const FIRST_SORT_ORDER = 1;

type SourceRow = typeof teamRosters.$inferSelect & { playerName: string; playerStatus: string; playerVisible: boolean };

function carriedFields(row: SourceRow): RosterFields {
  return { number: row.number, position: row.position, photoId: row.photoId };
}

function playerWarning(row: SourceRow): string | null {
  const notes = [row.playerStatus === "active" ? null : "nav aktīvs klubā", row.playerVisible ? null : "paslēpts mājaslapā"];
  const text = notes.filter(Boolean).join(", ");
  return text || null;
}

/** The season that receives the rosters, or the refusal why none can. */
function pickTargetSeason(
  seasonRows: { id: number; name: string; sortOrder: number | null }[], currentSeasonId: number, input: WizardInput,
): WizardPlan["season"] {
  const choices = rosterSeasonChoices(seasonRows, currentSeasonId);
  if (input.season.kind === "draft") {
    const { seasonId } = input.season;
    const chosen = choices.find((season) => season.id === seasonId);
    if (!chosen) throw new AdminInputError("Sezona nav atrasta.");
    if (!chosen.isDraft) throw new AdminInputError("Izvēlētā sezona nav melnraksts: tai jābūt jaunākai par pašreizējo sezonu.");
    return { id: chosen.id, name: chosen.name, sortOrder: chosen.sortOrder, isNew: false };
  }
  const { name } = input.season;
  const sameName = choices.find((season) => season.name === name);
  if (sameName) {
    // Typing the name of a draft that exists is the same as choosing it: a repeat run goes into the same season.
    if (!sameName.isDraft) throw new AdminInputError("Šim sporta veidam jau ir sezona ar šādu nosaukumu, un tā nav melnraksts.");
    return { id: sameName.id, name, sortOrder: sameName.sortOrder, isNew: false };
  }
  // A new season must stand freshest: an empty order would put it after every season that has one.
  const filled = seasonRows.flatMap((season) => (season.sortOrder === null ? [] : [season.sortOrder]));
  return { id: null, name, sortOrder: filled.length > 0 ? Math.max(...filled) + 1 : FIRST_SORT_ORDER, isNew: true };
}

async function readSourceRows(executor: Executor, teamIds: number[], seasonId: number): Promise<SourceRow[]> {
  if (teamIds.length === 0) return [];
  const rows = await executor.select({ row: teamRosters, playerName: players.name, playerStatus: players.status, playerVisible: players.isVisible }).from(teamRosters)
    .innerJoin(players, eq(players.id, teamRosters.playerId))
    .where(and(inArray(teamRosters.teamId, teamIds), eq(teamRosters.seasonId, seasonId), eq(teamRosters.hasLeft, false)));
  return rows.map(({ row, ...player }) => ({ ...row, ...player }));
}

/** The plan of the wizard for this input, read from the database (or from the saving transaction). */
export async function buildWizardPlan(executor: Executor, input: WizardInput): Promise<WizardPlan> {
  const [sport] = await executor.select().from(sports).where(eq(sports.id, input.sportId));
  if (!sport) throw new AdminInputError("Sporta veids nav atrasts.");
  if (sport.currentSeasonId === null) throw new AdminInputError(NO_CURRENT_SEASON_MESSAGE);

  const [seasonRows, sportTeams] = await Promise.all([
    executor.select({ id: seasons.id, name: seasons.name, sortOrder: seasons.sortOrder }).from(seasons).where(eq(seasons.sportId, sport.id)),
    executor.select().from(teams).where(eq(teams.sportId, sport.id)),
  ]);
  const season = pickTargetSeason(seasonRows, sport.currentSeasonId, input);
  const teamsById = new Map(sportTeams.map((team) => [team.id, team]));
  const activeTeamIds = sortTeams(sportTeams.filter((team) => team.isActive)).map((team) => team.id);

  const sourceRows = await readSourceRows(executor, activeTeamIds, sport.currentSeasonId);
  const teamOrder = new Map(activeTeamIds.map((id, index) => [id, index]));
  sourceRows.sort((a, b) => teamOrder.get(a.teamId)! - teamOrder.get(b.teamId)! || compareLatvian(a.playerName, b.playerName) || a.id - b.id);
  const rowsById = new Map(sourceRows.map((row) => [row.id, row]));

  // Every row of the current season must have been answered ("nowhere" is an answer): a row that appeared after the
  // screen was drawn would otherwise be dropped silently.
  const answered = new Set(input.moves.map((move) => move.rowId));
  if (sourceRows.some((row) => !answered.has(row.id))) throw new AdminInputError(OUTDATED_ROWS_MESSAGE);
  const targetOf = new Map<number, number>();
  for (const move of input.moves) {
    if (!rowsById.has(move.rowId)) throw new AdminInputError(OUTDATED_ROWS_MESSAGE);
    if (move.targetTeamId === null) continue;
    if (!teamsById.has(move.targetTeamId)) throw new AdminInputError("Mērķa komanda nav atrasta šajā sporta veidā.");
    targetOf.set(move.rowId, move.targetTeamId);
  }

  const targetRows = season.id === null ? [] : await executor.select().from(teamRosters).where(eq(teamRosters.seasonId, season.id));
  const existing = new Map(targetRows.map((row) => [`${row.playerId}:${row.teamId}`, row]));

  // One line per player and target team. Several source teams may send a player to one team (U15 and U16 → U17): the
  // row of the same team wins and brings its fields; otherwise the first row makes one empty row.
  const groups = new Map<string, SourceRow[]>();
  for (const row of sourceRows) {
    const target = targetOf.get(row.id);
    if (target === undefined) continue;
    const key = `${row.playerId}:${target}`;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  const lines: WizardLine[] = [];
  const counts: Record<WizardOutcome, number> = { create: 0, exists: 0, left: 0 };
  for (const [key, group] of groups) {
    const targetTeamId = targetOf.get(group[0].id)!;
    const sameTeamRow = group.find((row) => row.teamId === targetTeamId);
    const main = sameTeamRow ?? group[0];
    const present = existing.get(key);
    const outcome: WizardOutcome = !present ? "create" : present.hasLeft ? "left" : "exists";
    counts[outcome] += 1;
    lines.push({
      rowId: main.id,
      playerId: main.playerId,
      playerName: main.playerName,
      fromTeamNames: group.map((row) => teamsById.get(row.teamId)!.name),
      targetTeamId,
      targetTeamName: teamsById.get(targetTeamId)!.name,
      outcome,
      carried: outcome === "create" && sameTeamRow ? carriedFields(sameTeamRow) : null,
      warning: playerWarning(main),
    });
  }

  const version = versionOf({
    sport: [sport.id, sport.currentSeasonId],
    season: [season.id, season.name, season.sortOrder],
    source: sourceRows.map((row) => [row.id, row.playerId, row.teamId, row.hasLeft, row.number, row.position, row.photoId]),
    target: targetRows.map((row) => [row.id, row.playerId, row.teamId, row.hasLeft, row.number, row.position, row.photoId]),
    lines: lines.map((line) => [line.rowId, line.targetTeamId, line.outcome]),
  });
  return { season, lines, skipped: sourceRows.length - targetOf.size, counts, version };
}

/** "Pārbaudīt": the plan of the wizard. Reads only. */
export async function previewNewSeason(raw: unknown): Promise<SaveResult<WizardPlan>> {
  const input = parseWizardInput(raw);
  if ("error" in input) return input;
  try {
    return { ok: await buildWizardPlan(db, input) };
  } catch (error) {
    if (error instanceof AdminInputError) return { error: error.message };
    throw error;
  }
}

/**
 * "Izveidot sastāvus": all or nothing, in one transaction. The plan is rebuilt here and must have the version the
 * admin saw; the season is created when new, rows of the current season are not touched.
 */
export async function saveNewSeason(raw: unknown, afterCommit: AfterCommit): Promise<SaveResult<WizardSaved>> {
  const submission = parseWizardSubmission(raw);
  if ("error" in submission) return submission;

  return saveAsAdmin([], afterCommit, async (writer) => {
    const plan = await buildWizardPlan(writer.tx, submission.input);
    if (plan.version !== submission.version) throw new AdminInputError(OUTDATED_PLAN_MESSAGE);

    const seasonId = plan.season.id ?? (await writer.insert(seasons, {
      sportId: submission.input.sportId, name: plan.season.name, sortOrder: plan.season.sortOrder, createdAt: Date.now(),
    })).id;
    for (const line of plan.lines) {
      if (line.outcome !== "create") continue;
      await placeInRoster(writer, line.playerId, line.targetTeamId, seasonId, line.carried ?? undefined, null);
    }
    return { seasonId, seasonName: plan.season.name, counts: plan.counts };
  });
}

/** Names of the sport's active teams that have nobody in the season's roster (the warning before it becomes current). */
export async function emptyTeamNames(executor: Executor, sportId: number, seasonId: number): Promise<string[]> {
  const activeTeams = sortTeams(await executor.select().from(teams).where(and(eq(teams.sportId, sportId), eq(teams.isActive, true))));
  const filled = new Set((await executor.select({ teamId: teamRosters.teamId }).from(teamRosters)
    .where(and(eq(teamRosters.seasonId, seasonId), eq(teamRosters.hasLeft, false)))).map((row) => row.teamId));
  return activeTeams.filter((team) => !filled.has(team.id)).map((team) => team.name);
}

/** "Padarīt par pašreizējo": the site starts showing this season's rosters. The sport's links are checked as in its card. */
export async function makeSeasonCurrent(sportId: number, seasonId: number, afterCommit: AfterCommit): Promise<SaveResult<{ emptyTeams: string[] }>> {
  if (!Number.isSafeInteger(sportId) || sportId <= 0 || !Number.isSafeInteger(seasonId) || seasonId <= 0) return { error: BROKEN_WIZARD_INPUT };
  return saveAsAdmin([], afterCommit, async (writer) => {
    const sport = await requireSport(writer, sportId);
    const [season] = await writer.tx.select().from(seasons).where(eq(seasons.id, seasonId));
    if (!season || season.sportId !== sport.id) throw new AdminInputError("Sezona nav atrasta šajā sporta veidā.");
    if (sport.currentSeasonId === season.id) throw new AdminInputError("Šī sezona jau ir pašreizējā.");
    // Only a season fresher than the current one: switching back to an old season would hide the new rosters by mistake.
    const sportSeasons = await writer.tx.select({ id: seasons.id, name: seasons.name, sortOrder: seasons.sortOrder }).from(seasons).where(eq(seasons.sportId, sport.id));
    if (sport.currentSeasonId !== null && !rosterSeasonChoices(sportSeasons, sport.currentSeasonId).find((choice) => choice.id === season.id)?.isDraft) {
      throw new AdminInputError("Par pašreizējo var kļūt tikai melnraksta sezona, kas ir jaunāka par pašreizējo.");
    }
    await writer.update(sports, { id: sport.id }, { currentSeasonId: season.id });
    await requireSportLinks(writer, "sport", [sport.id]);
    return { emptyTeams: await emptyTeamNames(writer.tx, sport.id, season.id) };
  });
}
