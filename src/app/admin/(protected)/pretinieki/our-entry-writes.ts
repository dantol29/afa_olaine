import "server-only";

import { formatFullDate } from "@/lib/date-display";
import { and, asc, eq, inArray, or } from "drizzle-orm";

import { championships, entries, entryAliases, games, opponentAliases, opponents, seasons, sources, syncProposals, teams } from "@/db/schema";
import { AdminInputError, saveAsAdmin, type SaveResult } from "@/lib/admin-content-write";
import { parseOurEntryInput, type OurEntryTarget } from "@/lib/admin-input/our-entry";
import { mergeMarkOf, removeMergedRecord } from "@/lib/admin-merge/merge-write";
import { countOpenRows, openProposalsReferring, rewriteOneGameAnswers } from "@/lib/admin-merge/proposals";
import { entryUsingAlias, type EntryAlias } from "@/lib/entry-alias-owners";
import { keepMainChampionship } from "@/lib/home-championship-write";
import { nameKey } from "@/lib/player-import";
import { versionOf } from "@/lib/preview/version";
import { hasGameStarted } from "@/lib/rules/time";
import { gameFieldKey } from "@/lib/sync/keys";
import { upsertProposal } from "@/lib/sync/proposals/store";
import { readConnections, readKnownGame } from "@/lib/sync/snapshot";
import { draft } from "@/lib/sync/solve/game";
import { isEmptyProtocol } from "@/lib/sync/solve/protocol";
import type { AdminWrite, AuditWriter } from "@/lib/write/audit-write";
import type { Executor } from "@/lib/write/table-keys";

import { writeTeamLinks } from "../cempionati/entry-writes";

// "Tā ir mūsu komanda" (Pretinieki → card): an opponent that is really one of our entries (the sync once took a row of
// our own team for an opponent). The admin picks a championship of the opponent's sport and in it an existing entry or
// a new one; the plan shows what changes, the save does it in one write with the "was" check (the plan is built again
// inside the transaction and must have the version the admin saw):
// - a new entry is linked to the club teams the admin ticked (without one its games are in no team's filter);
// - the entry gets the opponent's name, its name variants and its source numbers as variants (entry_aliases); a name
//   or number another entry of the championship has refuses the whole plan (a number is unique within a championship,
//   entry-alias-owners.ts);
// - every game of this championship with the opponent on one side gets our entry on that side (home stays home, so the
//   score and the protocol's sides keep their meaning); a game where the entry already is the other side refuses the
//   plan. Games of the opponent in other championships are not touched;
// - the «Tā ir viena spēle» answers of this championship's connections that name the opponent are moved to our entry
//   (the sync finds an answer by a key naming both sides);
// - the sync's open questions that name the opponent are closed as outdated: of every championship when the opponent
//   is deleted (nothing may point at it any more), else of this championship's connections only (it still plays
//   elsewhere); and this championship's "who is this opponent?" questions about its name or one of its variants. The
//   next run asks again about what still stands;
// - each moved game that has started and has a stored protocol, and has an enabled link to a source, gets a "read
//   again" (`reread`): the next run reads its protocol whatever its age and, now with our side, binds the people it
//   recognises and asks about the rest (solve/game.ts). A manual protocol is not overwritten: the run only proposes;
// - the opponent is deleted when nothing else uses it; otherwise it stays with its own variants (it plays elsewhere);
// - a warning, no refusal: the entry already has a game against the same other side at the same date and time (its own
//   connection may have created it), so the move would leave two copies of one game for the admin to resolve.
// Every row is the admin's, with the merge mark of the opponent (write/merge-mark.ts), except a new entry (the admin's
// own choice of a record).

export const OUR_ENTRY_STALE_MESSAGE = "Kopš pārbaudes dati mainījušies — pārbaudiet vēlreiz, kas tiks mainīts.";

/**
 * What happens to a moved game's protocol:
 * - reread: read again by the next run with our side;
 * - manual: the admin edited it; the next run reads it again but only proposes the change;
 * - text: no enabled link to a source, the names on our side stay text;
 * - later: not played yet or no protocol stored; the sync reads it as usual.
 */
export type OurEntryProtocol = "reread" | "manual" | "text" | "later";

export type OurEntryGame = {
  id: number; date: string; startTime: string; home: string; away: string;
  /** Which side the opponent is, which becomes our entry. */
  side: "home" | "away";
  protocol: OurEntryProtocol;
};

export type OurEntryPlan = {
  opponent: { id: number; name: string };
  championship: { id: number; name: string };
  entry: { id: number | null; name: string };
  /** The club teams a new entry is given; none for an existing one, which keeps its own. */
  teams: string[];
  games: OurEntryGame[];
  /** Games of the opponent outside this championship: not changed. */
  otherGames: number;
  /** Variants the entry gets. */
  aliases: EntryAlias[];
  opponentRemoved: boolean;
  /** Open questions of the sync that are closed. */
  proposals: number;
  /** What the admin should look at after the save (nothing is refused for it). */
  warnings: string[];
  version: string;
};

type GameRow = typeof games.$inferSelect;

type MovedGame = OurEntryGame & { row: GameRow; lastAuditId: number | null; rereadSourceId: number | null };

type OurEntryRows = {
  opponent: typeof opponents.$inferSelect;
  opponentAliasRows: (typeof opponentAliases.$inferSelect)[];
  championship: { id: number; name: string };
  entry: { id: number | null; name: string };
  teams: { id: number; name: string }[];
  moved: MovedGame[];
  otherGameIds: number[];
  aliases: EntryAlias[];
  proposalIds: number[];
  proposalRows: number;
  warnings: string[];
};

/** "AFA Olaine Orange — FK Paraugs", as the admin knows the game. */
async function sideNames(executor: Executor, rows: readonly GameRow[]): Promise<Map<number, { home: string; away: string }>> {
  const entryIds = [...new Set(rows.flatMap((row) => [row.homeEntryId, row.awayEntryId]).filter((id): id is number => id !== null))];
  const opponentIds = [...new Set(rows.flatMap((row) => [row.homeOpponentId, row.awayOpponentId]).filter((id): id is number => id !== null))];
  const entryNames = new Map((entryIds.length === 0 ? [] : await executor.select({ id: entries.id, name: entries.name }).from(entries).where(inArray(entries.id, entryIds))).map((row) => [row.id, row.name]));
  const opponentNames = new Map((opponentIds.length === 0 ? [] : await executor.select({ id: opponents.id, name: opponents.name }).from(opponents).where(inArray(opponents.id, opponentIds))).map((row) => [row.id, row.name]));
  const nameOf = (entryId: number | null, opponentId: number | null) => (entryId !== null ? entryNames.get(entryId) : opponentNames.get(opponentId!)) ?? "";
  return new Map(rows.map((row) => [row.id, { home: nameOf(row.homeEntryId, row.homeOpponentId), away: nameOf(row.awayEntryId, row.awayOpponentId) }]));
}

async function readChampionship(executor: Executor, championshipId: number, sportId: number) {
  const [championship] = await executor.select({ id: championships.id, name: championships.name, sportId: seasons.sportId })
    .from(championships).innerJoin(seasons, eq(seasons.id, championships.seasonId)).where(eq(championships.id, championshipId));
  if (!championship) throw new AdminInputError("Čempionāts nav atrasts.");
  if (championship.sportId !== sportId) throw new AdminInputError("Čempionāts ir cita sporta veida nekā pretinieks.");
  return { id: championship.id, name: championship.name };
}

async function readTargetEntry(executor: Executor, target: OurEntryTarget): Promise<{ id: number | null; name: string }> {
  if (target.entryId === null) {
    const taken = await entryUsingAlias(executor, target.championshipId, { kind: "name", sourceType: null, value: target.name }, null);
    if (taken) throw new AdminInputError(`Šajā čempionātā jau ir pieteikums „${taken}” ar šādu nosaukumu vai variantu: izvēlieties to.`);
    return { id: null, name: target.name };
  }
  const [entry] = await executor.select().from(entries).where(eq(entries.id, target.entryId));
  if (!entry) throw new AdminInputError("Pieteikums nav atrasts.");
  if (entry.championshipId !== target.championshipId) throw new AdminInputError("Pieteikums nav šī čempionāta.");
  return { id: entry.id, name: entry.name };
}

/**
 * The variants the entry gets: the opponent's name and name variants (one per name key, none the entry already has
 * or is called), and its source numbers the entry has not got. One another entry of the championship uses refuses.
 */
async function aliasesFor(
  executor: Executor, championshipId: number, entry: { id: number | null; name: string },
  opponent: { name: string }, opponentAliasRows: readonly (typeof opponentAliases.$inferSelect)[],
): Promise<EntryAlias[]> {
  const own = entry.id === null ? [] : await executor.select().from(entryAliases).where(eq(entryAliases.ownerId, entry.id));
  const knownNames = new Set([entry.name, ...own.filter((row) => row.kind === "name").map((row) => row.value)].map(nameKey));
  const knownNumbers = new Set(own.filter((row) => row.kind === "external_id").map((row) => `${row.sourceType}|${row.value}`));
  const result: EntryAlias[] = [];
  for (const name of [opponent.name, ...opponentAliasRows.filter((row) => row.kind === "name").map((row) => row.value)]) {
    if (nameKey(name) === "" || knownNames.has(nameKey(name))) continue;
    knownNames.add(nameKey(name));
    result.push({ kind: "name", sourceType: null, value: name });
  }
  for (const row of opponentAliasRows) {
    if (row.kind !== "external_id" || knownNumbers.has(`${row.sourceType}|${row.value}`)) continue;
    knownNumbers.add(`${row.sourceType}|${row.value}`);
    result.push({ kind: "external_id", sourceType: row.sourceType, value: row.value });
  }
  for (const alias of result) {
    const owner = await entryUsingAlias(executor, championshipId, alias, entry.id);
    if (owner === null) continue;
    throw new AdminInputError(alias.kind === "name"
      ? `Nosaukums „${alias.value}” šajā čempionātā jau pieder pieteikumam „${owner}”. Ja pretinieks ir tas pieteikums, izvēlieties to.`
      : `Avota numurs ${alias.value} (${alias.sourceType}) šajā čempionātā jau pieder pieteikumam „${owner}”. Ja pretinieks ir tas pieteikums, izvēlieties to.`);
  }
  return result;
}

const OPPONENT_QUESTION_KINDS = ["unknown_opponent", "looks_like_us", "id_conflict"] as const;
const OPPONENT_KEY_NAME = /^opponent:[^|]*\|[^|]*\|(.*)$/;

/**
 * Open questions about the opponent:
 * - those that name it (by the known shapes of their JSON): of every championship when it is deleted (an answer naming
 *   it would be refused), else of this championship's connections only (it still plays elsewhere);
 * - this championship's "who is this opponent?" questions about its name or one of its name variants.
 */
async function proposalsToClose(
  executor: Executor, championshipId: number, opponentId: number, names: readonly string[], removed: boolean,
): Promise<number[]> {
  const sourceRows = await executor.select({ id: sources.id }).from(sources).innerJoin(entries, eq(entries.id, sources.entryId))
    .where(eq(entries.championshipId, championshipId));
  const here = new Set(sourceRows.map((row) => row.id));
  const referring = new Set(await openProposalsReferring(executor, { table: "opponents", id: opponentId }));
  const keys = new Set(names.map(nameKey));
  const open = await executor.select({ id: syncProposals.id, sourceId: syncProposals.sourceId, kind: syncProposals.kind, subjectKey: syncProposals.subjectKey })
    .from(syncProposals).where(eq(syncProposals.status, "open")).orderBy(asc(syncProposals.id));
  return open.filter((row) => {
    if (referring.has(row.id) && (removed || here.has(row.sourceId))) return true;
    if (!here.has(row.sourceId) || !(OPPONENT_QUESTION_KINDS as readonly string[]).includes(row.kind)) return false;
    const name = row.subjectKey.match(OPPONENT_KEY_NAME)?.[1];
    return name !== undefined && keys.has(nameKey(name));
  }).map((row) => row.id);
}

/**
 * Games the entry already has against the same other side at the same date and time: the entry's own connection may
 * have created the game already, and after the move there would be two copies of it.
 */
async function duplicateWarnings(executor: Executor, entry: { id: number | null; name: string }, moved: readonly MovedGame[]): Promise<string[]> {
  if (entry.id === null) return [];
  const warnings: string[] = [];
  for (const game of moved) {
    const other = game.side === "home" ? game.row.awayEntryId! : game.row.homeEntryId!;
    const twins = await executor.select({ id: games.id }).from(games).where(and(
      eq(games.date, game.date), eq(games.startTime, game.startTime),
      or(and(eq(games.homeEntryId, entry.id), eq(games.awayEntryId, other)), and(eq(games.homeEntryId, other), eq(games.awayEntryId, entry.id))),
    ));
    if (twins.length > 0) {
      warnings.push(`${formatFullDate(game.date)} ${game.startTime}: „${entry.name}” jau ir spēle pret „${game.side === "home" ? game.away : game.home}” tajā pašā laikā (Nr. ${twins.map((twin) => twin.id).join(", ")}). Pēc saglabāšanas būs divas — vienu dzēsiet.`);
    }
  }
  return warnings;
}

/** The smallest enabled connection the game is linked to: the "read again" belongs to it. */
export function rereadSourceOf(links: readonly { sourceId: number }[], enabled: ReadonlySet<number>): number | null {
  const ids = links.map((link) => link.sourceId).filter((sourceId) => enabled.has(sourceId));
  return ids.length === 0 ? null : Math.min(...ids);
}

async function readRows(executor: Executor, opponentId: number, target: OurEntryTarget, now: number): Promise<OurEntryRows> {
  const [opponent] = await executor.select().from(opponents).where(eq(opponents.id, opponentId));
  if (!opponent) throw new AdminInputError("Pretinieks nav atrasts.");
  const championship = await readChampionship(executor, target.championshipId, opponent.sportId);
  const entry = await readTargetEntry(executor, target);
  const newTeams = target.teamIds.length === 0 ? [] : await executor.select({ id: teams.id, name: teams.name }).from(teams)
    .where(inArray(teams.id, target.teamIds)).orderBy(asc(teams.id));
  if (newTeams.length !== target.teamIds.length) throw new AdminInputError("Komanda nav atrasta.");
  const opponentAliasRows = await executor.select().from(opponentAliases).where(eq(opponentAliases.ownerId, opponentId)).orderBy(asc(opponentAliases.id));

  const gameRows = await executor.select().from(games)
    .where(or(eq(games.homeOpponentId, opponentId), eq(games.awayOpponentId, opponentId))).orderBy(asc(games.date), asc(games.startTime), asc(games.id));
  // A game belongs to the championship of its entry: the other side is one of ours there.
  const otherEntryIds = [...new Set(gameRows.map((row) => (row.homeOpponentId === opponentId ? row.awayEntryId : row.homeEntryId)).filter((id): id is number => id !== null))];
  const championshipOf = new Map((otherEntryIds.length === 0 ? [] : await executor.select({ id: entries.id, championshipId: entries.championshipId })
    .from(entries).where(inArray(entries.id, otherEntryIds))).map((row) => [row.id, row.championshipId]));
  const inChampionship = gameRows.filter((row) => {
    const other = row.homeOpponentId === opponentId ? row.awayEntryId : row.homeEntryId;
    return other !== null && championshipOf.get(other) === championship.id;
  });
  const sides = await sideNames(executor, inChampionship);
  const enabled = new Set((await readConnections(executor)).filter((conn) => conn.enabled).map((conn) => conn.sourceId));
  const moved: MovedGame[] = [];
  for (const row of inChampionship) {
    const side = row.homeOpponentId === opponentId ? "home" : "away";
    const other = side === "home" ? row.awayEntryId : row.homeEntryId;
    if (entry.id !== null && other === entry.id) {
      throw new AdminInputError(`Spēlē ${formatFullDate(row.date)} „${entry.name}” jau ir otra puse: pieteikums nevar spēlēt pret sevi. Izvēlieties citu pieteikumu.`);
    }
    const known = await readKnownGame(executor, row);
    const rereadSourceId = rereadSourceOf(known.links, enabled);
    const played = hasGameStarted(row, now) && !isEmptyProtocol(known.protocol);
    const protocol: OurEntryProtocol = !played ? "later" : rereadSourceId === null ? "text" : known.protocolManual ? "manual" : "reread";
    moved.push({
      id: row.id, date: row.date, startTime: row.startTime, ...sides.get(row.id)!, side, protocol, row,
      lastAuditId: known.lastAuditId, rereadSourceId: protocol === "reread" || protocol === "manual" ? rereadSourceId : null,
    });
  }
  const aliases = await aliasesFor(executor, championship.id, entry, opponent, opponentAliasRows);
  const movedIds = new Set(moved.map((game) => game.id));
  const otherGameIds = gameRows.filter((row) => !movedIds.has(row.id)).map((row) => row.id);
  // Every name of the opponent, also those the entry already had (those are not copied, but still name it).
  const names = [opponent.name, ...opponentAliasRows.filter((row) => row.kind === "name").map((row) => row.value)];
  const proposalIds = await proposalsToClose(executor, championship.id, opponentId, names, otherGameIds.length === 0);
  const warnings = await duplicateWarnings(executor, entry, moved);
  return { opponent, opponentAliasRows, championship, entry, teams: newTeams, moved, aliases, proposalIds, proposalRows: await countOpenRows(executor, proposalIds), otherGameIds, warnings };
}

function planOf(rows: OurEntryRows): OurEntryPlan {
  const { opponent, championship, entry } = rows;
  const shown = {
    opponent: { id: opponent.id, name: opponent.name }, championship, entry, teams: rows.teams.map((team) => team.name),
    games: rows.moved.map(({ id, date, startTime, home, away, side, protocol }) => ({ id, date, startTime, home, away, side, protocol })),
    otherGames: rows.otherGameIds.length, aliases: rows.aliases, opponentRemoved: rows.otherGameIds.length === 0, proposals: rows.proposalRows,
    warnings: rows.warnings,
  };
  // Everything the write relies on: each game's last journal row catches an edit of the game or its protocol meanwhile.
  const version = versionOf([
    shown, rows.teams.map((team) => team.id), rows.opponentAliasRows.map((row) => [row.id, row.kind, row.sourceType, row.value]),
    rows.moved.map((game) => [game.id, game.lastAuditId, game.rereadSourceId, game.row.homeEntryId, game.row.awayEntryId]),
    rows.otherGameIds, rows.proposalIds,
  ]);
  return { ...shown, version };
}

/** "Pārbaudīt": what "Tā ir mūsu komanda" would change. Reads only. */
export async function planOurEntry(opponentId: number, target: OurEntryTarget, executor: Executor): Promise<SaveResult<OurEntryPlan>> {
  try {
    return { ok: planOf(await readRows(executor, opponentId, target, Date.now())) };
  } catch (error) {
    if (error instanceof AdminInputError) return { error: error.message };
    throw error;
  }
}

async function writeRows(writer: AuditWriter, rows: OurEntryRows, championshipId: number, now: number): Promise<{ entryId: number; rereads: number }> {
  const mark = mergeMarkOf(rows.opponent.id);
  const entryId = rows.entry.id ?? (await writer.insert(entries, { championshipId, name: rows.entry.name, createdAt: now })).id;
  if (rows.entry.id === null) await writeTeamLinks(writer, entryId, rows.teams.map((team) => team.id));
  for (const game of rows.moved) {
    await writer.update(games, { id: game.id }, game.side === "home"
      ? { homeOpponentId: null, homeEntryId: entryId }
      : { awayOpponentId: null, awayEntryId: entryId }, { mark });
  }
  for (const alias of rows.aliases) await writer.insert(entryAliases, { ownerId: entryId, ...alias, createdAt: now }, { mark });
  // «Tā ir viena spēle» answers of this championship's connections now name our entry; elsewhere it stays an opponent.
  const connections = await writer.tx.select({ id: sources.id }).from(sources).innerJoin(entries, eq(entries.id, sources.entryId))
    .where(eq(entries.championshipId, championshipId));
  await rewriteOneGameAnswers(writer, {
    from: { kind: "opponent", opponentId: rows.opponent.id }, to: { kind: "entry", entryId }, sourceIds: connections.map((row) => row.id),
  });
  if (rows.proposalIds.length > 0) {
    await writer.service.update(syncProposals).set({ status: "outdated", resolvedAt: now })
      .where(and(inArray(syncProposals.id, rows.proposalIds), eq(syncProposals.status, "open")));
  }
  let rereads = 0;
  for (const game of rows.moved) {
    if (game.rereadSourceId === null) continue;
    await upsertProposal(writer.service, writer.tx, draft("reread", {
      sourceId: game.rereadSourceId, gameId: game.id, subjectKey: gameFieldKey(game.id, "reread"),
      before: null, after: { opponentId: rows.opponent.id, entryId, requestedAt: now },
    }), now);
    rereads += 1;
  }
  if (rows.otherGameIds.length === 0) {
    // The entry holds copies of the names and numbers; the opponent's own variants go with it.
    for (const alias of rows.opponentAliasRows) await writer.remove(opponentAliases, { id: alias.id }, { mark });
    await removeMergedRecord(writer, "opponents", rows.opponent.id);
  }
  return { entryId, rereads };
}

/** "Saglabāt": the whole change in one write, refused when anything it relies on changed since "Pārbaudīt". */
export async function saveOurEntry(
  opponentId: number, formData: FormData, by: AdminWrite,
): Promise<SaveResult<{ entryId: number; opponentRemoved: boolean; rereads: number }>> {
  const parsed = parseOurEntryInput(formData);
  if (parsed.error !== undefined) return { error: parsed.error };
  // A new entry with the main team may let a former main championship back among the candidates: the current one stays.
  return saveAsAdmin([], by, (writer) => keepMainChampionship(writer, async () => {
    const now = Date.now();
    const rows = await readRows(writer.tx, opponentId, parsed.target, now);
    if (planOf(rows).version !== parsed.version) throw new AdminInputError(OUR_ENTRY_STALE_MESSAGE);
    const { entryId, rereads } = await writeRows(writer, rows, parsed.target.championshipId, now);
    return { entryId, opponentRemoved: rows.otherGameIds.length === 0, rereads };
  }));
}
