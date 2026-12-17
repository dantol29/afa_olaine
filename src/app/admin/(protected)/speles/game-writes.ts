import "server-only";

import { and, eq, inArray } from "drizzle-orm";

import { championships, entries, gameEvents, gameLineups, games, gameStaff, opponents, seasons, syncProposals } from "@/db/schema";
import { AdminInputError, saveAsAdmin, type SaveResult } from "@/lib/admin-content-write";
import { describeClash, findGameClashes, type GameClash } from "@/lib/admin-game-clashes";
import { oppositeSide, parseGameInput, parseQuickScore, type Side } from "@/lib/admin-input/games";
import { versionOf } from "@/lib/preview/version";
import { hasGameStarted, isGamePlayed } from "@/lib/rules/time";
import { rememberDeletedGame } from "@/lib/sync/ignored-games";
import { toStoredProposal, upsertProposal } from "@/lib/sync/proposals/store";
import { turnedProposal } from "@/lib/sync/proposals/swap-sides";
import { gameFieldKey } from "@/lib/sync/keys";
import { readConnections, readKnownGame } from "@/lib/sync/snapshot";
import { draft } from "@/lib/sync/solve/game";
import { isRereadExpired } from "@/lib/sync/solve/protocol";
import type { AdminWrite, AuditWriter } from "@/lib/write/audit-write";
import type { Executor } from "@/lib/write/table-keys";

import { createEntry } from "../cempionati/entry-writes";
import { rereadSourceOf } from "../pretinieki/our-entry-writes";
import { resolveVenue } from "../events/event-writes";

// Saves of the game's header (Spēles), kept apart from the Server Actions so tests can run them. A game has two sides,
// each either one of our entries or an opponent, at least one of them ours; both entries of one game belong to one
// championship, and an opponent to the sport of that championship. The place is a venue of the directory (a typed name
// picks the venue it already is, otherwise a new one is made). The game's protocol is edited in protocol-writes.ts.

type Game = typeof games.$inferSelect;

export type GameSaveResult = SaveResult<{ id: number }> | { error: string; clashes: GameClash[] };

/** A screen that shows the game as it no longer is: its save is refused. */
export const GAME_CHANGED_TEXT = "Spēle pa šo laiku ir mainīta. Pārlādējiet lapu un mēģiniet vēlreiz.";

export async function requireGame(executor: Executor, gameId: number): Promise<Game> {
  const [game] = await executor.select().from(games).where(eq(games.id, gameId));
  if (!game) throw new AdminInputError("Spēle nav atrasta.");
  return game;
}

/** The entry of one side of a game, or null when that side is an opponent. */
export function sideEntryId(game: Pick<Game, "homeEntryId" | "awayEntryId">, side: Side): number | null {
  return side === "home" ? game.homeEntryId : game.awayEntryId;
}

type ParsedGame = Exclude<ReturnType<typeof parseGameInput>, { error: string }>;

/** The championship the game is in and the sides as the database stores them, after checking that they fit together. */
async function resolveSides(executor: Executor, parsed: ParsedGame) {
  const [championship] = await executor.select({
    id: championships.id, periods: championships.periods, periodMinutes: championships.periodMinutes, sportId: seasons.sportId,
  }).from(championships).innerJoin(seasons, eq(seasons.id, championships.seasonId)).where(eq(championships.id, parsed.championshipId));
  if (!championship) throw new AdminInputError("Čempionāts nav atrasts.");

  const sides = { home: parsed.home, away: parsed.away };
  const entryIds = Object.values(sides).flatMap((side) => (side.kind === "entry" ? [side.entryId] : []));
  if (entryIds.length > 0) {
    const found = await executor.select({ id: entries.id, championshipId: entries.championshipId }).from(entries).where(inArray(entries.id, entryIds));
    if (found.length !== entryIds.length) throw new AdminInputError("Pieteikums nav atrasts.");
    if (found.some((entry) => entry.championshipId !== championship.id)) {
      throw new AdminInputError("Spēles pieteikumiem jābūt izvēlētajā čempionātā.");
    }
  }
  const opponentIds = Object.values(sides).flatMap((side) => (side.kind === "opponent" ? [side.opponentId] : []));
  if (opponentIds.length > 0) {
    const found = await executor.select({ id: opponents.id, sportId: opponents.sportId }).from(opponents).where(inArray(opponents.id, opponentIds));
    if (found.length !== opponentIds.length) throw new AdminInputError("Pretinieks nav atrasts.");
    if (found.some((opponent) => opponent.sportId !== championship.sportId)) {
      throw new AdminInputError("Pretiniekam jābūt tā paša sporta veida, kādā ir čempionāts.");
    }
  }
  return {
    championship,
    columns: {
      homeEntryId: parsed.home.kind === "entry" ? parsed.home.entryId : null,
      homeOpponentId: parsed.home.kind === "opponent" ? parsed.home.opponentId : null,
      awayEntryId: parsed.away.kind === "entry" ? parsed.away.entryId : null,
      awayOpponentId: parsed.away.kind === "opponent" ? parsed.away.opponentId : null,
    },
  };
}

/** Whether a save changes what decides a venue clash: where and when the game is, whether it is shown, how long it lasts. */
async function slotChanged(executor: Executor, before: Game, after: Pick<Game, "venueId" | "date" | "startTime" | "endTime" | "status" | "periods" | "periodMinutes">, championshipId: number): Promise<boolean> {
  const ownEntryId = before.homeEntryId ?? before.awayEntryId;
  const [previous] = ownEntryId === null ? [] : await executor.select({ championshipId: entries.championshipId }).from(entries).where(eq(entries.id, ownEntryId));
  return previous?.championshipId !== championshipId
    || (["venueId", "date", "startTime", "endTime", "status", "periods", "periodMinutes"] as const).some((field) => before[field] !== after[field]);
}

/** Our people stand only on our side: a side that becomes an opponent's must have none in the protocol. */
async function requireProtocolFitsSides(executor: Executor, gameId: number, columns: { homeEntryId: number | null; awayEntryId: number | null }) {
  const ours = (side: Side) => sideEntryId(columns, side) !== null;
  const [lineups, staffRows, eventRows] = await Promise.all([
    executor.select({ side: gameLineups.side }).from(gameLineups).where(eq(gameLineups.gameId, gameId)),
    executor.select({ side: gameStaff.side }).from(gameStaff).where(eq(gameStaff.gameId, gameId)),
    executor.select().from(gameEvents).where(eq(gameEvents.gameId, gameId)),
  ]);
  // An own goal stands on the side it counts for; its player is from the other side.
  const eventPeopleSides = eventRows.flatMap((event) => [
    ...(event.playerId === null ? [] : [event.kind === "own_goal" ? oppositeSide(event.side) : event.side]),
    ...(event.secondPlayerId === null ? [] : [event.side]),
  ]);
  const used = [...lineups.map((row) => row.side), ...staffRows.map((row) => row.side), ...eventPeopleSides];
  if (used.some((side) => !ours(side))) {
    throw new AdminInputError("Šajā pusē protokolā ir mūsu spēlētāji vai vadība. Vispirms izņemiet tos no sastāva, vadības un notikumiem, tad nomainiet pusi uz pretinieku. Ja saimnieki un viesi vienkārši ierakstīti otrādi, izmantojiet «Samainīt saimniekus un viesus».");
  }
}

/** Everything the game's card writes. A card showing something else is refused: saving it would put back what it shows
 *  over a newer entry (the quick score, another admin, the load). */
export function gameVersion(game: Game): string {
  return versionOf([
    game.homeEntryId, game.homeOpponentId, game.awayEntryId, game.awayOpponentId, game.venueId, game.date, game.startTime,
    game.endTime, game.homeScore, game.awayScore, game.extraTime, game.homePenalties, game.awayPenalties, game.status,
    game.round, game.playersPerSide, game.periods, game.periodMinutes, game.attendance, game.notes,
  ]);
}

/**
 * Creates the game (gameId null) or saves its header. A save carries `version`, the gameVersion of the card it was
 * typed on, and is refused when the game has been changed since, «Saglabāt tik un tā» too. A game that gets in the way of another game or an event at the
 * same venue (less than half an hour apart counts) is refused with what it clashes with, and saved when the same form is
 * sent again with `saveAnyway` ("Saglabāt tik un tā").
 */
export async function saveGame(gameId: number | null, formData: FormData, by: AdminWrite): Promise<GameSaveResult> {
  const parsed = parseGameInput(formData);
  if (parsed.error !== undefined) return { error: parsed.error };
  let clashes: GameClash[] = [];
  const result = await saveAsAdmin([], by, async (writer) => {
    const existing = gameId === null ? null : await requireGame(writer.tx, gameId);
    if (existing !== null && formData.get("version") !== gameVersion(existing)) throw new AdminInputError(GAME_CHANGED_TEXT);
    const { championship, columns } = await resolveSides(writer.tx, parsed);
    if (gameId !== null) await requireProtocolFitsSides(writer.tx, gameId, columns);
    const venueId = await resolveVenue(writer, parsed.venue);
    const fields = {
      ...columns, venueId, date: parsed.date, startTime: parsed.startTime, endTime: parsed.endTime,
      homeScore: parsed.homeScore, awayScore: parsed.awayScore, extraTime: parsed.extraTime,
      homePenalties: parsed.homePenalties, awayPenalties: parsed.awayPenalties, status: parsed.status, round: parsed.round,
      playersPerSide: parsed.playersPerSide, periods: parsed.periods, periodMinutes: parsed.periodMinutes,
      attendance: parsed.attendance, notes: parsed.notes,
    };
    // A game saved over a clash on purpose keeps being editable: the card's warning stays, but the save only asks again
    // when the time, place or length of the game changes.
    if (!parsed.saveAnyway && (existing === null || (await slotChanged(writer.tx, existing, fields, championship.id)))) {
      clashes = await findGameClashes(writer.tx, { ...fields, id: gameId }, championship);
      if (clashes.length > 0) {
        throw new AdminInputError(`Vieta šajā laikā ir aizņemta: ${clashes.map(describeClash).join("; ")}. Mainiet laiku vai vietu, vai saglabājiet tik un tā.`);
      }
    }
    if (gameId === null) return { id: (await writer.insert(games, { ...fields, createdAt: Date.now() })).id };
    await writer.update(games, { id: gameId }, fields);
    return { id: gameId };
  });
  return "error" in result ? { error: result.error, clashes } : result;
}

/** The score of a game that has none yet (quick entry on the admin home). Nothing else of the game is touched; a game
 *  that already has a score is refused, so an old form cannot overwrite a newer entry. */
export async function saveQuickScore(gameId: number, formData: FormData, by: AdminWrite, now: number = Date.now()): Promise<SaveResult<null>> {
  const parsed = parseQuickScore(formData);
  if ("error" in parsed) return parsed;
  return saveAsAdmin([], by, async (writer) => {
    const game = await requireGame(writer.tx, gameId);
    if (!isGamePlayed(game, now)) throw new AdminInputError("Rezultātu var ievadīt tikai notikušai spēlei (ne atceltai, ne pārceltai, ne vēl nesāktai).");
    if (game.homeScore !== null) throw new AdminInputError("Spēlei jau ir rezultāts. Atveriet spēli, lai to labotu.");
    await writer.update(games, { id: gameId }, { homeScore: parsed.homeScore, awayScore: parsed.awayScore });
    return null;
  });
}

/** What «Samainīt saimniekus un viesus» turns round in the header; a screen showing something else is refused. */
export function sidesVersion(game: Pick<Game, "homeEntryId" | "homeOpponentId" | "awayEntryId" | "awayOpponentId" | "homeScore" | "awayScore" | "homePenalties" | "awayPenalties">): string {
  return versionOf([
    game.homeEntryId, game.homeOpponentId, game.awayEntryId, game.awayOpponentId,
    game.homeScore, game.awayScore, game.homePenalties, game.awayPenalties,
  ]);
}

/**
 * Turns the game round in one write: the sides, the score, the shootout and the side of every protocol row (referees
 * have none). The changes are the admin's in the journal, so the load keeps them; the sync's stored questions and
 * answers about the game are turned with it (sync/proposals/swap-sides.ts).
 */
export async function swapGameSides(gameId: number, expectedVersion: string, by: AdminWrite): Promise<SaveResult<null>> {
  return saveAsAdmin([], by, async (writer) => {
    const game = await requireGame(writer.tx, gameId);
    if (sidesVersion(game) !== expectedVersion) throw new AdminInputError(GAME_CHANGED_TEXT);
    await writer.update(games, { id: gameId }, {
      homeEntryId: game.awayEntryId, homeOpponentId: game.awayOpponentId, awayEntryId: game.homeEntryId, awayOpponentId: game.homeOpponentId,
      homeScore: game.awayScore, awayScore: game.homeScore, homePenalties: game.awayPenalties, awayPenalties: game.homePenalties,
    });
    for (const row of await writer.tx.select().from(gameEvents).where(eq(gameEvents.gameId, gameId))) {
      await writer.update(gameEvents, { id: row.id }, { side: oppositeSide(row.side) });
    }
    for (const row of await writer.tx.select().from(gameLineups).where(eq(gameLineups.gameId, gameId))) {
      await writer.update(gameLineups, { id: row.id }, { side: oppositeSide(row.side) });
    }
    await swapStaffSides(writer, gameId);
    await swapProposalSides(writer, gameId);
    return null;
  });
}

async function swapStaffSides(writer: AuditWriter, gameId: number) {
  const rows = await writer.tx.select().from(gameStaff).where(eq(gameStaff.gameId, gameId));
  for (const row of rows) {
    // One person may stand on both sides (two of our entries), and is unique per side: the two rows then trade roles.
    const twin = rows.find((candidate) => candidate.staffId === row.staffId && candidate.side !== row.side);
    await writer.update(gameStaff, { id: row.id }, twin ? { roleText: twin.roleText } : { side: oppositeSide(row.side) });
  }
}

async function swapProposalSides(writer: AuditWriter, gameId: number) {
  const rows = await writer.tx.select().from(syncProposals).where(eq(syncProposals.gameId, gameId));
  const turned = rows.flatMap((row) => {
    const values = turnedProposal(row);
    return values ? [{ id: row.id, ...values }] : [];
  });
  // Two open questions may trade keys, and an open key is unique: they step aside first.
  for (const { id } of turned) await writer.service.update(syncProposals).set({ subjectKey: `swap:${id}` }).where(eq(syncProposals.id, id));
  for (const { id, ...values } of turned) await writer.service.update(syncProposals).set(values).where(eq(syncProposals.id, id));
}

/**
 * Deletes the game with all its parts (protocol, sources, proposals), each logged. A game a source delivered under a
 * number is remembered in the same transaction, so the sync does not create it again (sync/ignored-games.ts); one
 * linked without a number comes back at the next check. Cancelling is the better way for a game that was played; the
 * screen says so before it asks.
 */
export async function removeGame(writer: AuditWriter, gameId: number): Promise<void> {
  const [existing] = await writer.tx.select({ id: games.id }).from(games).where(eq(games.id, gameId));
  if (!existing) return;
  await rememberDeletedGame(writer, gameId);
  await writer.remove(games, { id: gameId });
}

export const NOT_STARTED_TEXT = "Spēle vēl nav sākusies: protokolu nolasīs parastā ielāde.";
export const NO_REREAD_SOURCE_TEXT = "Šai spēlei nav ieslēgta avota, no kura nolasīt protokolu.";
const REREAD_MESSAGE = "Protokolu lūdza nolasīt vēlreiz: to izdarīs nākamā ielāde";

/** "Nolasīt protokolu vēlreiz": the next load reads the game's protocol whatever its age (solve/game.ts). */
export async function orderProtocolReread(gameId: number, by: AdminWrite, now = Date.now()): Promise<SaveResult<null>> {
  return saveAsAdmin([], by, async (writer: AuditWriter) => {
    const game = await requireGame(writer.tx, gameId);
    if (!hasGameStarted(game, now)) throw new AdminInputError(NOT_STARTED_TEXT);
    const enabled = new Set((await readConnections(writer.tx)).filter((conn) => conn.enabled).map((conn) => conn.sourceId));
    const sourceId = rereadSourceOf((await readKnownGame(writer.tx, game)).links, enabled);
    if (sourceId === null) throw new AdminInputError(NO_REREAD_SOURCE_TEXT);
    // One already ordered reads the protocol as well; rewriting it would change what it may do with what it reads.
    const open = await writer.tx.select().from(syncProposals)
      .where(and(eq(syncProposals.gameId, gameId), eq(syncProposals.kind, "reread"), eq(syncProposals.status, "open")));
    if (open.some((row) => !isRereadExpired(toStoredProposal(row), now))) return null;
    // `confirm`: what differs is proposed, never written over the stored protocol (a change the admin turned down stays so).
    await upsertProposal(writer.service, writer.tx, draft("reread", {
      sourceId, gameId, subjectKey: gameFieldKey(gameId, "reread"), before: null, after: { requestedAt: now, confirm: true }, message: REREAD_MESSAGE,
    }), now);
    return null;
  });
}

export async function deleteGame(gameId: number, by: AdminWrite): Promise<SaveResult<null>> {
  return saveAsAdmin([], by, async (writer: AuditWriter) => {
    await removeGame(writer, gameId);
    return null;
  });
}

/** The entry for "Izveidot pieteikumu" in the game form: only in a friendly championship, where the club's team has
 *  no entry yet. The game itself is saved by the form afterwards. */
export async function createFriendlyEntry(championshipId: number, formData: FormData, by: AdminWrite) {
  return createEntry(championshipId, formData, by, { friendlyOnly: true });
}
