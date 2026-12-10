import "server-only";

import { and, eq, inArray } from "drizzle-orm";

import { entryRosters, gameEvents, gameLineups, gameReferees, games, gameStaff, players, staff } from "@/db/schema";
import { type BatchSaveResult, saveBatch } from "@/lib/admin-batch";
import { AdminInputError } from "@/lib/admin-content-write";
import { requirePlayer } from "@/lib/admin-club-write";
import {
  oppositeSide, parseGameEventInput, parseGameStaffInput, parseLineupDetails, parseLineupInput, parseRefereeInput, parseRoleTextInput, type Side,
} from "@/lib/admin-input/games";
import { createPreviewPlayer } from "@/lib/preview/roster-save";
import { versionOf } from "@/lib/preview/version";
import { keepsStoredPlayer } from "@/lib/protocol-form";
import type { AuditWriter } from "@/lib/write/audit-write";
import type { Executor } from "@/lib/write/table-keys";

import { requireGame, sideEntryId } from "./game-writes";

// The protocol of a game written by hand (Spēles → Protokols, Sastāvs, Vadība un tiesneši). Each tab collects its
// edits and saves them together; only the changed rows are written, each as its own journal row from the admin, so the
// sync can tell a protocol the admin edited from one it may replace. Our people stand on our sides only; an opponent's
// people are typed as text. The shirt number, the captain and the like are the game's own and never touch the entry's
// roster.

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

/** The place of a line as the form sends it; "none" is a line that has no number yet. */
function parseSequence(raw: FormDataEntryValue | null): number | null {
  if (raw === "none") return null;
  const value = Number(raw);
  if (typeof raw !== "string" || raw === "" || !Number.isSafeInteger(value) || value < 0) throw new AdminInputError("Nederīga vieta sarakstā.");
  return value;
}

/** Adds an event (stored null) or saves its edit. A new event without a place of its own goes to the end of the list. */
async function writeGameEvent(
  writer: AuditWriter, game: Game, stored: typeof gameEvents.$inferSelect | null, formData: FormData,
): Promise<number> {
  const parsed = parseGameEventInput(formData);
  if (parsed.error !== undefined) throw new AdminInputError(parsed.error);
  if (parsed.kind === "own_goal" && (parsed.secondPlayerId !== null || parsed.secondPlayerName !== null)) {
    throw new AdminInputError("Pašgolam nav otra dalībnieka.");
  }
  // The screen has no list for a person who is not ours and then sends no id at all: the stored player stays
  // (keepsStoredPlayer), unchecked, since an old or loaded line may name one where the admin could not pick.
  const keptPlayerId = stored !== null && !formData.has("playerId") && parsed.playerName === null && keepsStoredPlayer("player", stored, parsed) ? stored.playerId : null;
  const keptSecondId = stored !== null && !formData.has("secondPlayerId") && parsed.secondPlayerName === null && keepsStoredPlayer("second", stored, parsed) ? stored.secondPlayerId : null;
  // An own goal counts for the side it is recorded on and is scored by a player of the other side.
  if (parsed.playerId !== null) await requireEventPlayer(writer.tx, game, parsed.playerId, parsed.kind === "own_goal" ? oppositeSide(parsed.side) : parsed.side, parsed.playerId === stored?.playerId);
  if (parsed.secondPlayerId !== null) await requireEventPlayer(writer.tx, game, parsed.secondPlayerId, parsed.side, parsed.secondPlayerId === stored?.secondPlayerId);
  const fields = {
    kind: parsed.kind, side: parsed.side, playerId: parsed.playerId ?? keptPlayerId, playerName: parsed.playerName,
    secondPlayerId: parsed.secondPlayerId ?? keptSecondId, secondPlayerName: parsed.secondPlayerName,
    minute: parsed.minute, addedMinutes: parsed.addedMinutes, second: parsed.second,
  };
  const place = formData.has("sequence") ? parseSequence(formData.get("sequence")) : undefined;
  if (stored !== null) {
    await writer.update(gameEvents, { id: stored.id }, { ...fields, sequence: place });
    return stored.id;
  }
  let sequence = place;
  if (sequence === undefined) {
    const sequences = (await writer.tx.select({ sequence: gameEvents.sequence }).from(gameEvents).where(eq(gameEvents.gameId, game.id)))
      .flatMap((row) => (row.sequence === null ? [] : [row.sequence]));
    sequence = sequences.length === 0 ? 0 : Math.max(...sequences) + 1;
  }
  return (await writer.insert(gameEvents, { ...fields, gameId: game.id, sequence, createdAt: Date.now() })).id;
}

type EventRow = typeof gameEvents.$inferSelect;

/** What the Protokols tab shows of an event and may change. */
export const eventVersion = (row: Pick<EventRow, "kind" | "side" | "playerId" | "playerName" | "secondPlayerId" | "secondPlayerName" | "minute" | "addedMinutes" | "second" | "sequence">) =>
  versionOf([row.kind, row.side, row.playerId, row.playerName, row.secondPlayerId, row.secondPlayerName, row.minute, row.addedMinutes, row.second, row.sequence]);

/**
 * "Saglabāt izmaiņas" of Protokols (row kind "e"). A line that only moved arrives with its place alone, so a line the
 * sync wrote is not checked again just for being renumbered.
 */
export function saveProtocolChanges(gameId: number, formData: FormData, afterCommit: AfterCommit): Promise<BatchSaveResult> {
  return saveBatch(formData, ["e"], afterCommit, async (writer) => {
    const game = await requireGame(writer.tx, gameId);
    const find = async (id: number) => {
      const [row] = await writer.tx.select().from(gameEvents).where(and(eq(gameEvents.id, id), eq(gameEvents.gameId, gameId)));
      return row;
    };
    return {
      readOrder: () => writer.tx.select({ id: gameEvents.id, place: gameEvents.sequence }).from(gameEvents).where(eq(gameEvents.gameId, gameId)),
      rows: {
        e: {
          readVersion: async (id) => {
            const row = await find(id);
            return row ? eventVersion(row) : null;
          },
          remove: (id) => writer.remove(gameEvents, { id }),
          update: async (id, data) => {
            if (data.has("kind")) await writeGameEvent(writer, game, await find(id), data);
            else await writer.update(gameEvents, { id }, { sequence: parseSequence(data.get("sequence")) });
          },
          add: (data) => writeGameEvent(writer, game, null, data),
        },
      },
    };
  });
}

/** Puts a player into the game's lineup: one of the club's players (the entry's roster or anyone else), or a new hidden
 *  one typed in. Playing outside the entry does not change the entry's roster. */
async function insertLineupRow(writer: AuditWriter, game: Game, formData: FormData): Promise<number> {
  const parsed = parseLineupInput(formData);
  if (parsed.error !== undefined) throw new AdminInputError(parsed.error);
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
  const [already] = await writer.tx.select({ id: gameLineups.id }).from(gameLineups).where(and(eq(gameLineups.gameId, game.id), eq(gameLineups.playerId, playerId)));
  if (already) throw new AdminInputError("Šis spēlētājs jau ir spēles sastāvā.");
  const { side, number, isStarter, isCaptain, isGoalkeeper } = parsed;
  return (await writer.insert(gameLineups, { gameId: game.id, side, playerId, number, isStarter, isCaptain, isGoalkeeper, createdAt: Date.now() })).id;
}

type LineupRow = typeof gameLineups.$inferSelect;

/** What the Sastāvs tab shows of a lineup row and may change. */
export const lineupVersion = (row: Pick<LineupRow, "side" | "playerId" | "number" | "isStarter" | "isCaptain" | "isGoalkeeper">) =>
  versionOf([row.side, row.playerId, row.number, row.isStarter, row.isCaptain, row.isGoalkeeper]);

/** "Saglabāt izmaiņas" of a game's Sastāvs (row kind "l"): number, starter or substitute, captain, goalkeeper. */
export function saveLineupChanges(gameId: number, formData: FormData, afterCommit: AfterCommit): Promise<BatchSaveResult> {
  return saveBatch(formData, ["l"], afterCommit, async (writer) => {
    const game = await requireGame(writer.tx, gameId);
    return {
      rows: {
        l: {
          readVersion: async (id) => {
            const [row] = await writer.tx.select().from(gameLineups).where(and(eq(gameLineups.id, id), eq(gameLineups.gameId, gameId)));
            return row ? lineupVersion(row) : null;
          },
          remove: (id) => writer.remove(gameLineups, { id }),
          update: async (id, data) => {
            const parsed = parseLineupDetails(data);
            if (parsed.error !== undefined) throw new AdminInputError(parsed.error);
            await writer.update(gameLineups, { id }, parsed);
          },
          add: (data) => insertLineupRow(writer, game, data),
        },
      },
    };
  });
}

/** A person of the club's staff in the game with the role as the protocol writes it; an unknown person by name becomes
 *  a hidden staff record without a birthdate. */
async function insertGameStaff(writer: AuditWriter, game: Game, formData: FormData): Promise<number> {
  const parsed = parseGameStaffInput(formData);
  if (parsed.error !== undefined) throw new AdminInputError(parsed.error);
  const { side, roleText, staffId: pickedId, newName } = parsed;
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
    .where(and(eq(gameStaff.gameId, game.id), eq(gameStaff.staffId, staffId), eq(gameStaff.side, side)));
  if (already) throw new AdminInputError("Šis cilvēks jau ir pievienots šīs puses vadībai.");
  return (await writer.insert(gameStaff, { gameId: game.id, side, staffId, roleText, createdAt: Date.now() })).id;
}

function readRoleText(formData: FormData) {
  const parsed = parseRoleTextInput(formData);
  if (parsed.error !== undefined) throw new AdminInputError(parsed.error);
  return parsed;
}

/** What the Vadība un tiesneši tab shows of a staff row and of a referee. */
export const gameStaffVersion = (row: { side: string; staffId: number; roleText: string | null }) => versionOf([row.side, row.staffId, row.roleText]);
export const refereeVersion = (row: { name: string; roleText: string | null }) => versionOf([row.name, row.roleText]);

/** "Saglabāt izmaiņas" of Vadība un tiesneši: the club's people (row kind "s") and the referees ("j") in one save. */
export function saveGameStaffChanges(gameId: number, formData: FormData, afterCommit: AfterCommit): Promise<BatchSaveResult> {
  return saveBatch(formData, ["s", "j"], afterCommit, async (writer) => {
    const game = await requireGame(writer.tx, gameId);
    return {
      rows: {
        s: {
          readVersion: async (id) => {
            const [row] = await writer.tx.select().from(gameStaff).where(and(eq(gameStaff.id, id), eq(gameStaff.gameId, gameId)));
            return row ? gameStaffVersion(row) : null;
          },
          remove: (id) => writer.remove(gameStaff, { id }),
          update: async (id, data) => { await writer.update(gameStaff, { id }, readRoleText(data)); },
          add: (data) => insertGameStaff(writer, game, data),
        },
        j: {
          readVersion: async (id) => {
            const [row] = await writer.tx.select().from(gameReferees).where(and(eq(gameReferees.id, id), eq(gameReferees.gameId, gameId)));
            return row ? refereeVersion(row) : null;
          },
          remove: (id) => writer.remove(gameReferees, { id }),
          update: async (id, data) => { await writer.update(gameReferees, { id }, readRoleText(data)); },
          add: async (data) => {
            const parsed = parseRefereeInput(data);
            if (parsed.error !== undefined) throw new AdminInputError(parsed.error);
            return (await writer.insert(gameReferees, { gameId, ...parsed, createdAt: Date.now() })).id;
          },
        },
      },
    };
  });
}
