import "server-only";

import { and, eq, inArray } from "drizzle-orm";

import { entryRosters, gameEvents, gameLineups, gameReferees, games, gameStaff, players, staff } from "@/db/schema";
import { AdminInputError, saveAsAdmin, type SaveResult } from "@/lib/admin-content-write";
import { requirePlayer } from "@/lib/admin-club-write";
import {
  oppositeSide, parseGameEventInput, parseGameStaffInput, parseLineupDetails, parseLineupInput, parseRefereeInput, type Side,
} from "@/lib/admin-input/games";
import { movedOrder } from "@/lib/admin-protocol-order";
import { createPreviewPlayer } from "@/lib/preview/roster-save";
import type { AuditWriter } from "@/lib/write/audit-write";
import type { Executor } from "@/lib/write/table-keys";

import { requireGame, sideEntryId } from "./game-writes";

// The protocol of a game written by hand (Spēles → Protokols, Sastāvs, Vadība un tiesneši): one row at a time, each its
// own journal row from the admin, so the sync can tell a protocol the admin edited from one it may replace. Our people
// stand on our sides only; an opponent's people are typed as text. The shirt number, the captain and the like are the
// game's own and never touch the entry's roster.

type AfterCommit = () => void | Promise<void>;
type Game = typeof games.$inferSelect;

const OPPONENT_SIDE_MESSAGE = "Šī ir pretinieka puse: tā spēlētājus ievada ar tekstu, nevis no saraksta.";

function requireOurSide(game: Game, side: Side): number {
  const entryId = sideEntryId(game, side);
  if (entryId === null) throw new AdminInputError(OPPONENT_SIDE_MESSAGE);
  return entryId;
}

/** A player an event may name: one in the game's lineup or in the roster of either of its entries. A player of the
 *  club outside both is added to the lineup first, which keeps the entry's roster as it is. */
async function requireEventPlayer(executor: Executor, game: Game, playerId: number, side: Side, isUnchanged = false): Promise<void> {
  requireOurSide(game, side);
  // A player the event already names stays, even if he has since left the lineup and the rosters; his side is still checked.
  if (isUnchanged) return;
  const [player] = await executor.select({ id: players.id }).from(players).where(eq(players.id, playerId));
  if (!player) throw new AdminInputError("Spēlētājs nav atrasts.");
  const [inLineup] = await executor.select({ id: gameLineups.id }).from(gameLineups)
    .where(and(eq(gameLineups.gameId, game.id), eq(gameLineups.playerId, playerId)));
  if (inLineup) return;
  const entryIds = [game.homeEntryId, game.awayEntryId].filter((id): id is number => id !== null);
  const [inRoster] = await executor.select({ id: entryRosters.id }).from(entryRosters)
    .where(and(inArray(entryRosters.entryId, entryIds), eq(entryRosters.playerId, playerId)));
  if (!inRoster) throw new AdminInputError("Spēlētājs nav ne spēles sastāvā, ne pieteikuma sastāvā. Vispirms pievienojiet viņu spēles sastāvam (cilnē Sastāvs).");
}

async function requireGameEvent(executor: Executor, eventId: number) {
  const [event] = await executor.select().from(gameEvents).where(eq(gameEvents.id, eventId));
  if (!event) throw new AdminInputError("Notikums nav atrasts.");
  return event;
}

/** Adds an event to the protocol (eventId null) or saves its edit. A new event goes to the end of the list. */
export async function saveGameEvent(gameId: number, eventId: number | null, formData: FormData, afterCommit: AfterCommit): Promise<SaveResult<{ id: number }>> {
  const parsed = parseGameEventInput(formData);
  if (parsed.error !== undefined) return { error: parsed.error };
  return saveAsAdmin([], afterCommit, async (writer) => {
    const game = await requireGame(writer.tx, gameId);
    const stored = eventId === null ? null : await requireGameEvent(writer.tx, eventId);
    if (stored !== null && stored.gameId !== gameId) throw new AdminInputError("Notikums nav atrasts.");
    if (parsed.kind === "own_goal" && (parsed.secondPlayerId !== null || parsed.secondPlayerName !== null)) {
      throw new AdminInputError("Pašgolam nav otra dalībnieka.");
    }
    // An own goal counts for the side it is recorded on and is scored by a player of the other side.
    if (parsed.playerId !== null) await requireEventPlayer(writer.tx, game, parsed.playerId, parsed.kind === "own_goal" ? oppositeSide(parsed.side) : parsed.side, parsed.playerId === stored?.playerId);
    if (parsed.secondPlayerId !== null) await requireEventPlayer(writer.tx, game, parsed.secondPlayerId, parsed.side, parsed.secondPlayerId === stored?.secondPlayerId);
    const fields = {
      kind: parsed.kind, side: parsed.side, playerId: parsed.playerId, playerName: parsed.playerName,
      secondPlayerId: parsed.secondPlayerId, secondPlayerName: parsed.secondPlayerName,
      minute: parsed.minute, addedMinutes: parsed.addedMinutes, second: parsed.second,
    };
    if (eventId !== null) {
      await writer.update(gameEvents, { id: eventId }, fields);
      return { id: eventId };
    }
    const sequences = (await writer.tx.select({ sequence: gameEvents.sequence }).from(gameEvents).where(eq(gameEvents.gameId, gameId)))
      .flatMap((row) => (row.sequence === null ? [] : [row.sequence]));
    const sequence = sequences.length === 0 ? 0 : Math.max(...sequences) + 1;
    return { id: (await writer.insert(gameEvents, { ...fields, gameId, sequence, createdAt: Date.now() })).id };
  });
}

export async function deleteGameEvent(eventId: number, afterCommit: AfterCommit): Promise<SaveResult<null>> {
  return saveAsAdmin([], afterCommit, async (writer) => {
    const [event] = await writer.tx.select({ id: gameEvents.id }).from(gameEvents).where(eq(gameEvents.id, eventId));
    if (event) await writer.remove(gameEvents, { id: eventId });
    return null;
  });
}

/** One place up or down in the protocol: the lines are numbered afresh in shown order, only changed numbers written. */
export async function moveGameEvent(eventId: number, direction: "up" | "down", afterCommit: AfterCommit): Promise<SaveResult<null>> {
  return saveAsAdmin([], afterCommit, async (writer) => {
    const event = await requireGameEvent(writer.tx, eventId);
    const lines = await writer.tx.select({ id: gameEvents.id, sequence: gameEvents.sequence }).from(gameEvents).where(eq(gameEvents.gameId, event.gameId));
    // An update that changes nothing writes nothing, so only the lines whose number moved reach the journal.
    for (const [sequence, id] of movedOrder(lines, eventId, direction).entries()) await writer.update(gameEvents, { id }, { sequence });
    return null;
  });
}

async function requireLineupRow(executor: Executor, rowId: number) {
  const [row] = await executor.select().from(gameLineups).where(eq(gameLineups.id, rowId));
  if (!row) throw new AdminInputError("Sastāva rinda nav atrasta.");
  return row;
}

/** Puts a player into the game's lineup: one of the club's players (the entry's roster or anyone else), or a new hidden
 *  one typed in. Playing outside the entry does not change the entry's roster. */
export async function saveLineupRow(gameId: number, formData: FormData, afterCommit: AfterCommit): Promise<SaveResult<{ id: number }>> {
  const parsed = parseLineupInput(formData);
  if (parsed.error !== undefined) return { error: parsed.error };
  return saveAsAdmin([], afterCommit, async (writer) => {
    const game = await requireGame(writer.tx, gameId);
    requireOurSide(game, parsed.side);
    let playerId: number;
    if (parsed.player.kind === "existing") {
      playerId = (await requirePlayer(writer, parsed.player.playerId)).id;
    } else {
      const { name, birthdate } = parsed.player;
      const [known] = await writer.tx.select({ id: players.id }).from(players).where(and(eq(players.name, name), eq(players.birthdate, birthdate)));
      if (known) throw new AdminInputError("Šāds spēlētājs jau ir klubā: izvēlieties viņu no saraksta („cits kluba spēlētājs”), nevis veidojiet jaunu.");
      playerId = await createPreviewPlayer(writer, { name, birthdate, status: "external", approximateDate: false });
    }
    const [already] = await writer.tx.select({ id: gameLineups.id }).from(gameLineups).where(and(eq(gameLineups.gameId, gameId), eq(gameLineups.playerId, playerId)));
    if (already) throw new AdminInputError("Šis spēlētājs jau ir spēles sastāvā.");
    const { side, number, isStarter, isCaptain, isGoalkeeper } = parsed;
    return { id: (await writer.insert(gameLineups, { gameId, side, playerId, number, isStarter, isCaptain, isGoalkeeper, createdAt: Date.now() })).id };
  });
}

/** The number, starter / substitute, captain and goalkeeper marks of one lineup row. */
export async function updateLineupRow(rowId: number, formData: FormData, afterCommit: AfterCommit): Promise<SaveResult<{ id: number }>> {
  const parsed = parseLineupDetails(formData);
  if (parsed.error !== undefined) return { error: parsed.error };
  return saveAsAdmin([], afterCommit, async (writer) => {
    await requireLineupRow(writer.tx, rowId);
    await writer.update(gameLineups, { id: rowId }, parsed);
    return { id: rowId };
  });
}

export async function removeLineupRow(rowId: number, afterCommit: AfterCommit): Promise<SaveResult<null>> {
  return saveAsAdmin([], afterCommit, async (writer) => {
    const [row] = await writer.tx.select({ id: gameLineups.id }).from(gameLineups).where(eq(gameLineups.id, rowId));
    if (row) await writer.remove(gameLineups, { id: rowId });
    return null;
  });
}

/** A person of the club's staff in the game with the role as the protocol writes it; an unknown person by name becomes
 *  a hidden staff record without a birthdate. */
export async function saveGameStaffRow(gameId: number, formData: FormData, afterCommit: AfterCommit): Promise<SaveResult<{ id: number }>> {
  const parsed = parseGameStaffInput(formData);
  if (parsed.error !== undefined) return { error: parsed.error };
  const { side, roleText, staffId: pickedId, newName } = parsed;
  return saveAsAdmin([], afterCommit, async (writer: AuditWriter) => {
    const game = await requireGame(writer.tx, gameId);
    requireOurSide(game, side);
    let staffId: number;
    if (pickedId !== null) {
      const [found] = await writer.tx.select({ id: staff.id }).from(staff).where(eq(staff.id, pickedId));
      if (!found) throw new AdminInputError("Cilvēks nav atrasts.");
      staffId = found.id;
    } else {
      const [known] = await writer.tx.select({ id: staff.id }).from(staff).where(eq(staff.name, newName!));
      if (known) throw new AdminInputError("Cilvēks ar šādu vārdu jau ir vadības sarakstā: izvēlieties viņu no saraksta, nevis veidojiet jaunu.");
      staffId = (await writer.insert(staff, { name: newName!, status: "external", isVisible: false, createdAt: Date.now() })).id;
    }
    const [already] = await writer.tx.select({ id: gameStaff.id }).from(gameStaff)
      .where(and(eq(gameStaff.gameId, gameId), eq(gameStaff.staffId, staffId), eq(gameStaff.side, side)));
    if (already) throw new AdminInputError("Šis cilvēks jau ir pievienots šīs puses vadībai.");
    return { id: (await writer.insert(gameStaff, { gameId, side: side, staffId, roleText: roleText, createdAt: Date.now() })).id };
  });
}

export async function removeGameStaffRow(rowId: number, afterCommit: AfterCommit): Promise<SaveResult<null>> {
  return saveAsAdmin([], afterCommit, async (writer) => {
    const [row] = await writer.tx.select({ id: gameStaff.id }).from(gameStaff).where(eq(gameStaff.id, rowId));
    if (row) await writer.remove(gameStaff, { id: rowId });
    return null;
  });
}

export async function saveReferee(gameId: number, formData: FormData, afterCommit: AfterCommit): Promise<SaveResult<{ id: number }>> {
  const parsed = parseRefereeInput(formData);
  if (parsed.error !== undefined) return { error: parsed.error };
  return saveAsAdmin([], afterCommit, async (writer) => {
    await requireGame(writer.tx, gameId);
    return { id: (await writer.insert(gameReferees, { gameId, ...parsed, createdAt: Date.now() })).id };
  });
}

export async function removeReferee(rowId: number, afterCommit: AfterCommit): Promise<SaveResult<null>> {
  return saveAsAdmin([], afterCommit, async (writer) => {
    const [row] = await writer.tx.select({ id: gameReferees.id }).from(gameReferees).where(eq(gameReferees.id, rowId));
    if (row) await writer.remove(gameReferees, { id: rowId });
    return null;
  });
}
