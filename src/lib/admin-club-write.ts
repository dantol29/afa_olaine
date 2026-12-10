import "server-only";

import { and, eq, inArray, isNull } from "drizzle-orm";
import type { SQLiteTable } from "drizzle-orm/sqlite-core";

import { playerAliases, players, seasons, sports, staffAliases, teams } from "@/db/schema";
import { AdminInputError } from "@/lib/admin-content-write";
import type { parseAliasInput } from "@/lib/admin-input/aliases";
import { describeReferences, findBlockingReferences } from "@/lib/admin-references";
import { type SportLinkProblem, sportLinkProblems } from "@/lib/rules/sport-links";
import type { AuditWriter, WriteOptions } from "@/lib/write/audit-write";

// Checks shared by the club screens (sports and seasons, teams, staff) inside their writes. A refusal is an
// AdminInputError: the write rolls back and the form shows the message.

/** Which screen saved: the same broken link reads differently from the sport's card and from the team's card. */
export type SportLinkSide = "sport" | "team";

const SPORT_LINK_MESSAGES: Record<SportLinkSide, Record<SportLinkProblem, string>> = {
  sport: {
    "main-team-other-sport": "Pamatkomandai jābūt šī sporta veida komandai.",
    "main-team-inactive": "Pamatkomandai jābūt aktīvai komandai.",
    "season-other-sport": "Pašreizējai sezonai jābūt šī sporta veida sezonai.",
  },
  team: {
    "main-team-other-sport": "Šī ir sporta veida pamatkomanda: sporta veidu var mainīt tikai pēc tam, kad sadaļā Sezonas → Sporta veidi izvēlēta cita pamatkomanda.",
    "main-team-inactive": "Šī ir sporta veida pamatkomanda: to var padarīt neaktīvu tikai pēc tam, kad sadaļā Sezonas → Sporta veidi izvēlēta cita pamatkomanda.",
    "season-other-sport": "Pašreizējai sezonai jābūt šī sporta veida sezonai.",
  },
};

/**
 * Re-reads the sports this write touched, after its changes, and refuses if a main team or a current season broke
 * the rule. Only those sports: another sport's old problem must not block an unrelated save.
 */
export async function requireSportLinks(writer: AuditWriter, side: SportLinkSide, sportIds: readonly number[]): Promise<void> {
  if (sportIds.length === 0) return;
  const touchedSports = await writer.tx.select().from(sports).where(inArray(sports.id, [...sportIds]));
  const teamIds = touchedSports.flatMap((sport) => (sport.mainTeamId === null ? [] : [sport.mainTeamId]));
  const seasonIds = touchedSports.flatMap((sport) => (sport.currentSeasonId === null ? [] : [sport.currentSeasonId]));
  const linkedTeams = teamIds.length > 0 ? await writer.tx.select().from(teams).where(inArray(teams.id, teamIds)) : [];
  const linkedSeasons = seasonIds.length > 0 ? await writer.tx.select().from(seasons).where(inArray(seasons.id, seasonIds)) : [];
  for (const sport of touchedSports) {
    const mainTeam = linkedTeams.find((team) => team.id === sport.mainTeamId) ?? null;
    const season = linkedSeasons.find((row) => row.id === sport.currentSeasonId) ?? null;
    const [problem] = sportLinkProblems(sport, mainTeam, season);
    if (problem) throw new AdminInputError(SPORT_LINK_MESSAGES[side][problem]);
  }
}

/** Refuses a delete while other records point at the row; `advice` says what to do instead. */
export async function requireUnreferenced(writer: AuditWriter, table: SQLiteTable, id: number, what: string, advice: string): Promise<void> {
  const references = await findBlockingReferences(writer.tx, table, id);
  if (references.length > 0) {
    throw new AdminInputError(`${what} nevar dzēst: uz to atsaucas citi ieraksti (${describeReferences(references)}). ${advice}`);
  }
}

/** The player a form or a roster row points at; they may have been deleted in another tab meanwhile. */
export async function requirePlayer(writer: AuditWriter, playerId: number) {
  const [player] = await writer.tx.select().from(players).where(eq(players.id, playerId));
  if (!player) throw new AdminInputError("Spēlētājs nav atrasts.");
  return player;
}

/** The sport a form picked; it may have been deleted in another tab meanwhile. */
export async function requireSport(writer: AuditWriter, sportId: number) {
  const [sport] = await writer.tx.select().from(sports).where(eq(sports.id, sportId));
  if (!sport) throw new AdminInputError("Sporta veids nav atrasts.");
  return sport;
}

type PersonAliasTable = typeof playerAliases | typeof staffAliases;
type ParsedAlias = Exclude<ReturnType<typeof parseAliasInput>, { error: string }>;

/**
 * Adds a name variant or a source number to a player or a person. A name may repeat only on another owner; a number
 * of one source type belongs to one owner (the database has the same unique index). `takenMessage` names the owner.
 * `options`: a merge passes its mark (write/merge-mark.ts).
 */
export async function insertPersonAlias(
  writer: AuditWriter,
  table: PersonAliasTable,
  ownerId: number,
  alias: ParsedAlias,
  takenMessage: string,
  options?: WriteOptions,
): Promise<{ id: number }> {
  const sameValue = and(
    eq(table.kind, alias.kind),
    eq(table.value, alias.value),
    alias.sourceType === null ? isNull(table.sourceType) : eq(table.sourceType, alias.sourceType),
  );
  const [same] = await writer.tx.select({ ownerId: table.ownerId }).from(table)
    .where(alias.kind === "external_id" ? sameValue : and(sameValue, eq(table.ownerId, ownerId)));
  if (same) throw new AdminInputError(same.ownerId === ownerId ? "Šāds variants jau ir." : takenMessage);
  const { id } = await writer.insert(table, { ownerId, ...alias, createdAt: Date.now() }, options);
  return { id };
}
