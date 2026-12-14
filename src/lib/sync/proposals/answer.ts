import "server-only";

import { and, asc, desc, eq, inArray, ne, or } from "drizzle-orm";

import { db } from "@/db/client";
import {
  auditLog, entries, entryAliases, entryRosters, gameEvents, gameLineups, games, gameSources, gameStaff, opponentAliases, opponents, photos,
  PERSON_STATUSES, playerAliases, players, staff, staffAliases, syncProposals, venueAliases, venues,
} from "@/db/schema";
import { entryUsingAlias } from "@/lib/entry-alias-owners";
import { nameKey } from "@/lib/player-import";
import { createPreviewPlayer } from "@/lib/preview/roster-save";
import { isForeignKeyError, missingReferences, noReferences, protocolValues, type References } from "@/lib/sync/apply";
import { forgetLinkedNumbers, rememberedNumbersOf } from "@/lib/sync/ignored-games";
import { answerPersonTableOf, canonicalJson, gameFieldKey, sameCanonical } from "@/lib/sync/keys";
import { questionEntryId, samePersonGroups } from "@/lib/sync/proposals/same-person";
import { type ProposalRow, type StoredAnswer, toStoredProposal, upsertProposal } from "@/lib/sync/proposals/store";
import { proposalVersion } from "@/lib/sync/proposals/version";
import { isAllowedLogoUrl } from "@/lib/sync/registry";
import { readConnections, readKnownGame } from "@/lib/sync/snapshot";
import { currentValue, draft, fieldColumns, type ObservationSummary, questionDrafts, storedSide } from "@/lib/sync/solve/game";
import {
  answerHolds, answersOf, authorSide, canonicalProtocol, type DeferredRow, isEmptyProtocol, isRereadExpired, type KeptQuestion,
  type ProtocolQuestion, questionRow, rowsKey, type RowContent,
} from "@/lib/sync/solve/protocol";
import type {
  Connection, GameField, GameRow, ObservedRosterRow, SideRef, ObservedSide, Occurrence, ProposalKind, ProposalStatus, ProtocolRows, Side,
  SideMatch, StoredProposal,
} from "@/lib/sync/types";
import { type AuditWriter, RowNotFoundError, withWrite } from "@/lib/write/audit-write";
import { type Executor, tableName } from "@/lib/write/table-keys";

// The admin's answers to the sync's proposals and questions: "apply" (with a choice where the question needs one) and
// "reject". One write transaction per answer (or per batch of answers, all or nothing). In it, in this order:
//   1. the proposal is still open, otherwise the answer is stale;
//   2. its version (proposals/version.ts) is the one the admin saw, otherwise stale with the new difference;
//   3. the stored data is still what the proposal calls "was", otherwise the proposal becomes 'outdated' (committed)
//      and the answer is stale;
//   4. for a "who is it?" / "which side?" question, its row is found in the current protocol (see bindEvent),
//      otherwise 'outdated' as well;
//   5. the writes, then `status = applied | rejected` and `resolved_at`.
// Rejecting changes nothing but the status: `after_json` stays as it was, so the sync does not ask the same again.
//
// Who writes: the club data an answer brings is the sync's of the proposal's connection (the source's value, a name
// variant, a link, a protocol row), so a field taken from the source does not become a "manual" one and later source
// changes keep following the usual rules. Only what the admin decides or types in is written as the admin: a new
// player or staff member, cancelling a game or removing its link, a time or venue typed for a new game.
//
// Steps 3 and 4 happen before any write of the answer, so marking a proposal outdated never commits half an answer
// (one order to read a protocol again goes with such a mark, see applyProtocolChanged).

type AfterCommit = () => void | Promise<void>;
type PersonStatus = (typeof players.$inferInsert)["status"];

export type AnswerOptions = {
  /** The person who answers; every journal row of the answer carries them. */
  userId: number;
  /** The public cache reset of the calling Server Action (see audit-write.ts `afterCommit`). */
  afterCommit: AfterCommit;
  db?: Executor;
  now?: () => number;
};

/** A proposal as the screen shows it, with the version the answer must carry back. */
export type ProposalView = {
  id: number; sourceId: number; gameId: number | null; kind: ProposalKind; subjectKey: string; message: string;
  status: ProposalStatus; before: unknown; after: unknown; version: string;
  /** Our entry of a "who is it?" question, for grouping the open ones (same-person.ts); null for every other. */
  entryId: number | null;
};

/**
 * - disabled: the proposal's connection is turned off (rejecting still works);
 * - missing: a row the answer points at (player, opponent, venue, game, link) was deleted or merged meanwhile;
 * - unsupported: this kind can only be rejected;
 * - address: the logo address is not one the connection may use (https on the source's own host).
 */
export type AnswerRefusal = "disabled" | "missing" | "unsupported" | "address";

/** A question about the same person that this answer could not settle: it stays open (see answerPerson). */
export type LeftOpen = { proposalId: number; gameId: number };

/** A question as the admin's screen showed it: only these are answered along with the one the admin answered. */
export type SeenQuestion = { proposalId: number; version: string };

export type AnswerResult =
  | { ok: true; leftOpen?: LeftOpen[] }
  /** Nothing written: the proposal changed, was answered elsewhere or went out of date; `current` is how it is now. */
  | { stale: { current: ProposalView | null } }
  | { refused: AnswerRefusal }
  /** The choice does not fit the question (a message for the admin). */
  | { error: string };

export type AnswersResult =
  | { ok: { applied: number; leftOpen?: LeftOpen[] } }
  | { stale: { current: ProposalView[] } }
  | { refused: AnswerRefusal; proposalId: number }
  | { error: string; proposalId: number };

/** Texts of the screens for each refusal and for a stale answer. */
export const ANSWER_TEXTS: Readonly<Record<AnswerRefusal | "stale", string>> = {
  stale: "Dati mainījušies, kamēr skatījāties: pārskatiet jauno atšķirību un izvēlieties vēlreiz.",
  disabled: "Pieslēgums ir izslēgts: ieteikumu var tikai noraidīt.",
  missing: "Ieraksts, uz kuru atbilde norāda, vairs nav (dzēsts vai apvienots).",
  unsupported: "Šo jautājumu var tikai noraidīt.",
  address: "Logo adrese nav atļauta: tikai https no paša avota vietnes.",
};

export type NewPlayerChoice = { kind: "newPlayer"; name: string; birthdate: string; status: PersonStatus; approximateDate: boolean };

/** The admin's choice for proposals that need one; plain "apply" (field changes, protocol, logo) needs none. */
export type Choice =
  | { kind: "player"; playerId: number }
  | NewPlayerChoice
  | { kind: "staff"; staffId: number }
  | { kind: "newStaff"; name: string; status: PersonStatus }
  /** "Which side?": the side, and our player when the side is ours (null: the name stays text). */
  | { kind: "side"; side: Side; playerId: number | null }
  | { kind: "opponent"; opponentId: number }
  | { kind: "newOpponent" }
  /** "It is our entry" (looks like us, name and number disagree, unknown name). */
  | { kind: "entry"; entryId: number }
  | { kind: "venue"; venueId: number }
  | { kind: "newVenue" }
  /** "Which team is ours" (Viola): the team's number in the list. */
  | { kind: "team"; externalId: string }
  /** "Is it this game?" — yes, this candidate. */
  | { kind: "sameGame"; gameId: number }
  /**
   * A new game: "no, another game" of a same-game question, or the game of a new-game question. `sourceId` picks the
   * connection's variant (which variant?), `time` and `venueId` fill what the source does not give (typed by the admin).
   */
  | { kind: "newGame"; sourceId?: number; time?: string; venueId?: number }
  /** A game that disappeared from the source: cancel it, or remove the link of this connection. */
  | { kind: "cancelGame" }
  | { kind: "unlinkGame" };

class AnswerStop extends Error {
  constructor(readonly result: Exclude<AnswerResult, { ok: true } | { stale: unknown }>) {
    super("The answer was refused.");
    this.name = "AnswerStop";
  }
}

const refuse = (reason: AnswerRefusal): never => {
  throw new AnswerStop({ refused: reason });
};
const invalid = (message: string): never => {
  throw new AnswerStop({ error: message });
};

/**
 * The player is already in the line-up of this game. Thrown before anything of the question is written, so one question
 * among a person's several can be left open without undoing the rest.
 */
class LineupTaken extends AnswerStop {
  constructor() {
    super({ error: "Šis spēlētājs šīs spēles sastāvā jau ir." });
  }
}

const WRONG_CHOICE = "Šim jautājumam neder šāda atbilde.";
const HH_MM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Texts of a choice that cannot be stored (checked before anything is read or written). */
export const CHOICE_TEXTS = {
  invalid: "Nederīga atbilde.",
  name: "Jānorāda vārds.",
  birthdate: "Nederīgs dzimšanas datums: jābūt īstam datumam GGGG-MM-DD.",
  status: "Nederīgs statuss.",
  side: "Puse jāizvēlas: mājinieki vai viesi.",
  time: "Laiks jānorāda kā HH:MM.",
} as const;

const isId = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) > 0;
const isText = (value: unknown): value is string => typeof value === "string" && value.trim() !== "";

/** A real calendar date "YYYY-MM-DD" (2011-13-45 is not one). */
export function isCalendarDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

const isStatus = (value: unknown) => (PERSON_STATUSES as readonly unknown[]).includes(value);

/**
 * The choice as it came from the form is checked at this boundary: ids are positive integers, texts are not empty,
 * dates are real dates, statuses and sides are known values. null — fine; otherwise the message for the admin.
 */
export function choiceError(choice: unknown): string | null {
  if (choice === undefined) return null;
  if (typeof choice !== "object" || choice === null) return CHOICE_TEXTS.invalid;
  const value = choice as Record<string, unknown>;
  const optionalId = (key: string) => value[key] === undefined || isId(value[key]);
  switch (value.kind) {
    case "player": return isId(value.playerId) ? null : CHOICE_TEXTS.invalid;
    case "staff": return isId(value.staffId) ? null : CHOICE_TEXTS.invalid;
    case "opponent": return isId(value.opponentId) ? null : CHOICE_TEXTS.invalid;
    case "entry": return isId(value.entryId) ? null : CHOICE_TEXTS.invalid;
    case "venue": return isId(value.venueId) ? null : CHOICE_TEXTS.invalid;
    case "sameGame": return isId(value.gameId) ? null : CHOICE_TEXTS.invalid;
    case "newOpponent": case "newVenue": case "cancelGame": case "unlinkGame": return null;
    case "team": return isText(value.externalId) ? null : CHOICE_TEXTS.invalid;
    case "newPlayer":
      if (!isText(value.name)) return CHOICE_TEXTS.name;
      if (!isCalendarDate(value.birthdate)) return CHOICE_TEXTS.birthdate;
      if (!isStatus(value.status)) return CHOICE_TEXTS.status;
      return typeof value.approximateDate === "boolean" ? null : CHOICE_TEXTS.invalid;
    case "newStaff":
      if (!isText(value.name)) return CHOICE_TEXTS.name;
      return isStatus(value.status) ? null : CHOICE_TEXTS.status;
    case "side":
      if (value.side !== "home" && value.side !== "away") return CHOICE_TEXTS.side;
      return value.playerId === null || isId(value.playerId) ? null : CHOICE_TEXTS.invalid;
    case "newGame":
      if (!optionalId("sourceId") || !optionalId("venueId")) return CHOICE_TEXTS.invalid;
      return value.time === undefined || (typeof value.time === "string" && HH_MM.test(value.time)) ? null : CHOICE_TEXTS.time;
    default: return CHOICE_TEXTS.invalid;
  }
}

// ---------------------------------------------------------------------------
// Keys
// ---------------------------------------------------------------------------

const GAME_FIELD_KEY = /^game:(\d+)\|(.+)$/;
const ENTRY_ROSTER_KEY = /^entryroster:(\d+)\|(number|position)$/;
const WHO_GAME_KEY = /^who:game:(\d+)\|/;
const WHO_ENTRY_KEY = /^who:entry:(\d+)\|/;
const OUR_TEAM_KEY = /^ourteam:(\d+)\|/;
const OPPONENT_KEY = /^opponent:[^|]*\|[^|]*\|(.*)$/;

const GAME_FIELDS: readonly GameField[] = ["date", "startTime", "venueId", "score", "penalties", "extraTime", "status", "round", "attendance"];
const isGameField = (field: string): field is GameField => (GAME_FIELDS as readonly string[]).includes(field);
const FIELD_KINDS = new Set<ProposalKind>(["manual_differs", "late_change", "sources_disagree"]);
const NEW_GAME_KINDS = new Set<ProposalKind>(["same_game", "no_time", "no_venue", "new_game_variant"]);

function keyNumber(pattern: RegExp, key: string): number {
  const match = key.match(pattern);
  if (!match) throw new Error(`Unexpected proposal key ${key}.`);
  return Number(match[1]);
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

export function viewOf(row: ProposalRow, entryId: number | null = null): ProposalView {
  const stored = toStoredProposal(row);
  return {
    id: row.id, sourceId: row.sourceId, gameId: row.gameId, kind: stored.kind, subjectKey: row.subjectKey, message: row.message,
    status: stored.status, before: stored.before, after: stored.after, version: proposalVersion(row), entryId,
  };
}

/** The rows with the entry of each "who is it?" question, read from its game. */
type EntryRow = { kind: string; subjectKey: string; gameId: number | null; after?: unknown; afterJson?: string | null };

async function withEntries<Row extends EntryRow>(
  executor: Executor, rows: readonly Row[],
): Promise<(Row & { entryId: number | null })[]> {
  const contentOf = (row: Row): unknown => row.after ?? (row.afterJson ? JSON.parse(row.afterJson) : null);
  const ids = [...new Set(rows.flatMap((row) => (row.kind === "unknown_person" && row.gameId !== null ? [row.gameId] : [])))];
  const found = ids.length === 0 ? [] : await executor.select({ id: games.id, homeEntryId: games.homeEntryId, awayEntryId: games.awayEntryId })
    .from(games).where(inArray(games.id, ids));
  const byId = new Map(found.map((game) => [game.id, game]));
  return rows.map((row) => ({
    ...row, entryId: row.kind === "unknown_person" ? questionEntryId(row.subjectKey, byId.get(row.gameId ?? -1), contentOf(row)) : null,
  }));
}

async function readRow(executor: Executor, id: number): Promise<ProposalRow | undefined> {
  const [row] = await executor.select().from(syncProposals).where(eq(syncProposals.id, id)).limit(1);
  return row;
}

/** Open proposals of some connections, as the screen lists them (oldest first). */
export async function readOpenProposals(executor: Executor = db, sourceIds?: readonly number[]): Promise<ProposalView[]> {
  const rows = await executor.select().from(syncProposals).where(eq(syncProposals.status, "open")).orderBy(asc(syncProposals.id));
  const wanted = rows.filter((row) => sourceIds === undefined || sourceIds.includes(row.sourceId));
  return (await withEntries(executor, wanted)).map((row) => viewOf(row, row.entryId));
}

async function gameRow(executor: Executor, gameId: number): Promise<GameRow | undefined> {
  const [row] = await executor.select().from(games).where(eq(games.id, gameId)).limit(1);
  return row;
}

async function opponentLogo(executor: Executor, sportId: number, name: string) {
  const [row] = await executor.select({ id: opponents.id, url: photos.url }).from(opponents)
    .leftJoin(photos, eq(photos.id, opponents.logoPhotoId)).where(and(eq(opponents.sportId, sportId), eq(opponents.name, name))).limit(1);
  return row;
}

type ProtocolBefore = { version: number | null; rows: ProtocolRows };

/**
 * The stored protocol is still the proposal's "was": the same version and rows. No "was" (a disagreement about the
 * protocol of a game created without one): still no protocol at all.
 */
async function sameProtocol(executor: Executor, gameId: number, before: ProtocolBefore | null): Promise<boolean> {
  const row = await gameRow(executor, gameId);
  if (!row) return false;
  const known = await readKnownGame(executor, row);
  if (before === null) return known.protocolVersion === null && isEmptyProtocol(known.protocol);
  return known.protocolVersion === before.version && canonicalProtocol(known.protocol) === canonicalProtocol(before.rows);
}

/** Step 3: the stored data is still what the proposal calls "was". Kinds without a "was" are checked by the version alone. */
async function matchesBefore(executor: Executor, proposal: StoredProposal, conn: Connection): Promise<boolean> {
  const { kind, subjectKey, before } = proposal;
  const gameField = subjectKey.match(GAME_FIELD_KEY);
  if (gameField && FIELD_KINDS.has(kind)) {
    if (gameField[2] === "protocol") return sameProtocol(executor, Number(gameField[1]), before as ProtocolBefore | null);
    const row = await gameRow(executor, Number(gameField[1]));
    return row !== undefined && isGameField(gameField[2]) && sameCanonical(currentValue(row, gameField[2]), before);
  }
  const rosterField = subjectKey.match(ENTRY_ROSTER_KEY);
  if (rosterField) {
    const [row] = await executor.select().from(entryRosters).where(eq(entryRosters.id, Number(rosterField[1]))).limit(1);
    return row !== undefined && sameCanonical(row[rosterField[2] as "number" | "position"], before);
  }
  if (kind === "protocol_changed" && gameField) return sameProtocol(executor, Number(gameField[1]), before as ProtocolBefore);
  if (kind === "game_missing" && gameField) {
    const row = await gameRow(executor, Number(gameField[1]));
    return row !== undefined && sameCanonical(row, before);
  }
  if (kind === "logo_manual") {
    const name = subjectKey.match(OPPONENT_KEY)?.[1];
    const current = name === undefined ? undefined : await opponentLogo(executor, conn.sportId, name);
    return current !== undefined && (current.url ?? null) === (before ?? null);
  }
  return true;
}

// ---------------------------------------------------------------------------
// Writing helpers
// ---------------------------------------------------------------------------

type ApplyContext = {
  /** Writes as the admin (what the admin decided or typed). */
  admin: AuditWriter;
  /** Writes as the sync of the proposal's connection. */
  sync: AuditWriter;
  tx: Executor;
  proposal: StoredProposal;
  conn: Connection;
  choice: Choice | undefined;
  now: number;
};

/** What the apply leaves in `after_json.answer` (questions about people and sides), or "outdated" (nothing written). */
type ApplyOutcome = { answer?: StoredAnswer } | "outdated";

async function requireReferences(executor: Executor, fill: (refs: References) => void): Promise<void> {
  const refs = noReferences();
  fill(refs);
  if ((await missingReferences(executor, refs)).length > 0) refuse("missing");
}

function protocolReferences(rows: ProtocolRows) {
  return (refs: References) => {
    for (const event of rows.events) {
      if (event.playerId !== null) refs.players.add(event.playerId);
      if (event.secondPlayerId !== null) refs.players.add(event.secondPlayerId);
    }
    for (const lineup of rows.lineups) refs.players.add(lineup.playerId);
    for (const member of rows.staff) refs.staff.add(member.staffId);
  };
}

type AliasTable = typeof playerAliases | typeof staffAliases | typeof venueAliases | typeof opponentAliases | typeof entryAliases;

/** A name variant of an owner, unless it is the owner's name or one of its variants already (compared by nameKey). */
async function addNameAlias(ctx: ApplyContext, table: AliasTable, ownerId: number, ownerName: string, name: string): Promise<void> {
  if (nameKey(name) === nameKey(ownerName)) return;
  // The alias tables share their columns; one of them stands for all in the query builder's types.
  const aliases = table as typeof playerAliases;
  const known = await ctx.tx.select({ value: aliases.value }).from(aliases).where(and(eq(aliases.ownerId, ownerId), eq(aliases.kind, "name")));
  if (known.some((alias) => nameKey(alias.value) === nameKey(name))) return;
  await ctx.sync.insert(aliases, { ownerId, kind: "name", sourceType: null, value: name, createdAt: ctx.now });
}

const NUMBER_TAKEN = "Šis avota numurs jau pieder citam ierakstam: izvēlieties to.";

/**
 * The owner's number in the source. A number another owner has is refused: people and venues have unique numbers in
 * the database; an entry's number must be unique among the entries of its own championship (the matcher reads it
 * there), while last season's entry may keep the same club number (entry-alias-owners.ts).
 */
async function addNumberAlias(ctx: ApplyContext, table: AliasTable, ownerId: number, value: string): Promise<void> {
  const aliases = table as typeof playerAliases;
  const owners = await ctx.tx.select({ ownerId: aliases.ownerId }).from(aliases)
    .where(and(eq(aliases.kind, "external_id"), eq(aliases.sourceType, ctx.conn.type), eq(aliases.value, value)));
  if (owners.some((owner) => owner.ownerId === ownerId)) return;
  if (owners.length > 0 && (table === playerAliases || table === staffAliases || table === venueAliases)) invalid(NUMBER_TAKEN);
  if (table === entryAliases) {
    const [entry] = await ctx.tx.select({ championshipId: entries.championshipId }).from(entries).where(eq(entries.id, ownerId)).limit(1);
    if (!entry) refuse("missing");
    if (await entryUsingAlias(ctx.tx, entry.championshipId, { kind: "external_id", sourceType: ctx.conn.type, value }, ownerId)) invalid(NUMBER_TAKEN);
  }
  await ctx.sync.insert(aliases, { ownerId, kind: "external_id", sourceType: ctx.conn.type, value, createdAt: ctx.now });
}

/** The player of a "who is it?" answer: one on file, or a new one created by the admin (hidden, as in the preview). */
async function resolvePlayer(ctx: ApplyContext): Promise<number> {
  const { choice } = ctx;
  if (choice?.kind === "player") {
    await requireReferences(ctx.tx, (refs) => refs.players.add(choice.playerId));
    return choice.playerId;
  }
  if (choice?.kind === "newPlayer") {
    return createPreviewPlayer(ctx.admin, { ...choice, name: choice.name.trim() });
  }
  return invalid(WRONG_CHOICE);
}

async function resolveStaff(ctx: ApplyContext): Promise<number> {
  const { choice } = ctx;
  if (choice?.kind === "staff") {
    await requireReferences(ctx.tx, (refs) => refs.staff.add(choice.staffId));
    return choice.staffId;
  }
  if (choice?.kind === "newStaff") {
    const created = await ctx.admin.insert(staff, {
      name: choice.name.trim(), birthdate: null, photoId: null, description: null, status: choice.status, isVisible: false, playerId: null, createdAt: ctx.now,
    });
    return created.id;
  }
  return invalid(WRONG_CHOICE);
}

/** The name variant and, when the source gave one, the number of the person a "who is it?" answer named. */
async function rememberPlayer(ctx: ApplyContext, playerId: number, name: string | null, personId: string | null | undefined): Promise<void> {
  const [player] = await ctx.tx.select({ name: players.name }).from(players).where(eq(players.id, playerId)).limit(1);
  if (!player) refuse("missing");
  if (name !== null && name.trim() !== "") await addNameAlias(ctx, playerAliases, playerId, player.name, name);
  if (personId) await addNumberAlias(ctx, playerAliases, playerId, personId);
}

// ---------------------------------------------------------------------------
// Per kind
// ---------------------------------------------------------------------------

/** "Apply" of a field change, a late change or one connection's value: written as the sync of the connection. */
async function applyField(ctx: ApplyContext): Promise<ApplyOutcome> {
  const { proposal, now } = ctx;
  const value = proposal.kind === "sources_disagree" ? (proposal.after as { value: unknown }).value : proposal.after;
  const rosterField = proposal.subjectKey.match(ENTRY_ROSTER_KEY);
  if (rosterField) {
    await ctx.sync.update(entryRosters, { id: Number(rosterField[1]) }, { [rosterField[2]]: value });
    return {};
  }
  const [, gameIdText, field] = proposal.subjectKey.match(GAME_FIELD_KEY) ?? [];
  const gameId = Number(gameIdText);
  if (field === "protocol") {
    // A value stored before the questions travelled with it has none: the next run that reads the protocol asks them.
    const { rows, deferred, questions } = value as { rows: ProtocolRows; deferred?: DeferredRow[]; questions?: KeptQuestion[] };
    const sourceId = questionSourceOf(proposal);
    await acceptProtocol(ctx, gameId, rows, questions, sourceId);
    if (questions === undefined && (deferred?.length ?? 0) > 0) await orderReread(ctx, gameId, sourceId);
  } else if (field !== undefined && isGameField(field)) {
    // No choice offers "nothing" (the sync never proposes it); an older card that did is out of date.
    if (value === null) return "outdated";
    const columns = fieldColumns(field, value as never);
    if (columns.venueId !== undefined) await requireReferences(ctx.tx, (refs) => refs.venues.add(columns.venueId!));
    await ctx.sync.update(games, { id: gameId }, columns);
  } else {
    throw new Error(`Unexpected field proposal ${proposal.subjectKey}.`);
  }
  if (proposal.kind === "sources_disagree") {
    // "Take this connection's value": the other connections' proposals about the same field are rejected, so they do
    // not come back with the same content.
    await ctx.admin.service.update(syncProposals).set({ status: "rejected", resolvedAt: now }).where(and(
      eq(syncProposals.subjectKey, proposal.subjectKey), eq(syncProposals.kind, "sources_disagree"),
      eq(syncProposals.status, "open"), ne(syncProposals.id, proposal.id),
    ));
  }
  return {};
}

/**
 * The one way a protocol is taken from a source: its rows replace the stored ones, its questions are asked at once with
 * the new version (a line-up row or coach without a person lives only in them), and the open questions of the game that
 * are not among them are closed as outdated. `sourceId`: the connection the sync asks them for, so the next run
 * refreshes the same rows. `questions` left out (a value stored before they travelled with it): only the rows.
 */
async function acceptProtocol(
  ctx: ApplyContext, gameId: number, rows: ProtocolRows, questions: readonly KeptQuestion[] | undefined, sourceId: number,
): Promise<void> {
  await requireReferences(ctx.tx, protocolReferences(rows));
  await ctx.sync.replaceProtocol(gameId, protocolValues(rows, ctx.now));
  if (questions === undefined) return;
  const [mark] = await ctx.tx.select({ id: auditLog.id }).from(auditLog)
    .where(and(eq(auditLog.tableName, tableName(games)), eq(auditLog.recordKey, String(gameId)))).orderBy(desc(auditLog.id)).limit(1);
  const drafts = acceptedDrafts(questions, sourceId, gameId, mark.id);
  const ofGame = await questionRowsOf(ctx.tx, gameId);
  for (const draft of drafts) {
    if (!isTurnedDown(draft, ofGame)) await upsertProposal(ctx.admin.service, ctx.tx, draft, ctx.now);
  }
  const asked = new Set(drafts.map((draft) => `${draft.sourceId}|${draft.subjectKey}`));
  for (const row of ofGame) {
    if (row.status === "open" && !asked.has(`${row.sourceId}|${row.subjectKey}`)) await closeAs(ctx.admin, row.id, "outdated", ctx.now);
  }
}

/** The connection the questions of a taken protocol are asked for: the one the sync asks them for. */
function questionSourceOf(proposal: Pick<StoredProposal, "kind" | "sourceId" | "after">): number {
  if (proposal.kind !== "sources_disagree") return proposal.sourceId;
  return Math.min(...(proposal.after as { values: { sourceId: number }[] }).values.map((entry) => entry.sourceId));
}

/** The questions a taken protocol asks: marked `brief`, having no candidates yet (would-create.ts). */
function acceptedDrafts(questions: readonly KeptQuestion[], sourceId: number, gameId: number, version: number | null) {
  const full = questions.map((question): ProtocolQuestion => ({ ...question, candidates: [], pending: [] }));
  return questionDrafts(full, sourceId, gameId, version, false).map((draft) => ({ ...draft, after: { ...(draft.after as object), brief: true } }));
}

function questionRowsOf(executor: Executor, gameId: number): Promise<ProposalRow[]> {
  return executor.select().from(syncProposals)
    .where(and(eq(syncProposals.gameId, gameId), inArray(syncProposals.kind, ["unknown_person", "side_unknown"])));
}

/** The admin rejected this question about this very row, and none is open in its place: accepting does not ask it. */
function isTurnedDown(draft: { sourceId: number; subjectKey: string; after: unknown }, stored: readonly ProposalRow[]): boolean {
  const same = stored.filter((row) => row.sourceId === draft.sourceId && row.subjectKey === draft.subjectKey);
  return !same.some((row) => row.status === "open")
    && same.some((row) => row.status === "rejected" && questionRow(toStoredProposal(row).after) === questionRow(draft.after));
}

/** How many questions of each protocol card accepting it would leave out, by proposal id, for the card's count. */
export async function turnedDownQuestions(executor: Executor, views: readonly ProposalView[]): Promise<Record<number, number>> {
  const result: Record<number, number> = {};
  for (const view of views) {
    const offered = view.kind === "protocol_changed" ? view.after
      : view.kind === "sources_disagree" && view.subjectKey.endsWith("|protocol") ? (view.after as { value?: unknown }).value : null;
    const questions = (offered as { questions?: KeptQuestion[] } | null)?.questions;
    if (view.gameId === null || !questions?.length) continue;
    const stored = await questionRowsOf(executor, view.gameId);
    const skipped = acceptedDrafts(questions, questionSourceOf(view), view.gameId, null).filter((draft) => isTurnedDown(draft, stored));
    if (skipped.length > 0) result[view.id] = skipped.length;
  }
  return result;
}

/**
 * Has the next load read a game's protocol whatever its age, to ask what an older card could not: a card stored without
 * the questions of its waiting rows. What the load reads is proposed, never written over the stored protocol by itself.
 */
async function orderReread(ctx: ApplyContext, gameId: number, sourceId: number): Promise<void> {
  const open = await ctx.tx.select().from(syncProposals)
    .where(and(eq(syncProposals.gameId, gameId), eq(syncProposals.kind, "reread"), eq(syncProposals.status, "open")));
  // One already ordered (our side changed) reads the protocol as well, and says more about what to do with it.
  if (open.some((row) => !isRereadExpired(toStoredProposal(row), ctx.now))) return;
  await upsertProposal(ctx.admin.service, ctx.tx, draft("reread", {
    sourceId, gameId, subjectKey: gameFieldKey(gameId, "reread"), before: null, after: { requestedAt: ctx.now, confirm: true },
    message: "Protokolā bija rindas bez cilvēka: nākamā ielāde to nolasīs vēlreiz un par tām pajautās",
  }), ctx.now);
}

async function applyProtocolChanged(ctx: ApplyContext): Promise<ApplyOutcome> {
  const gameId = keyNumber(GAME_FIELD_KEY, ctx.proposal.subjectKey);
  const { rows, deferred, questions } = ctx.proposal.after as { rows: ProtocolRows; deferred?: DeferredRow[]; questions?: KeptQuestion[] };
  // A card stored before the questions were kept cannot ask about its waiting rows: taking it would lose them.
  if (questions === undefined && (deferred?.length ?? 0) > 0) {
    // The one write of an outdated answer: without it an older game would never be read, and those rows never asked.
    await orderReread(ctx, gameId, ctx.proposal.sourceId);
    return "outdated";
  }
  await acceptProtocol(ctx, gameId, rows, questions, ctx.proposal.sourceId);
  return {};
}

/** A game gone from the source: cancelled, or its link to this connection removed; both are the admin's decision. */
async function applyGameMissing(ctx: ApplyContext): Promise<ApplyOutcome> {
  const gameId = keyNumber(GAME_FIELD_KEY, ctx.proposal.subjectKey);
  if (ctx.choice?.kind === "cancelGame") {
    await ctx.admin.update(games, { id: gameId }, { status: "cancelled" });
    // The game is off: there is nothing left to ask about the other connections that lost it.
    await ctx.admin.service.update(syncProposals).set({ status: "outdated", resolvedAt: ctx.now }).where(and(
      eq(syncProposals.subjectKey, ctx.proposal.subjectKey), eq(syncProposals.kind, "game_missing"),
      eq(syncProposals.status, "open"), ne(syncProposals.id, ctx.proposal.id),
    ));
    return {};
  }
  if (ctx.choice?.kind === "unlinkGame") {
    const [link] = await ctx.tx.select({ id: gameSources.id }).from(gameSources)
      .where(and(eq(gameSources.gameId, gameId), eq(gameSources.sourceId, ctx.proposal.sourceId))).limit(1);
    if (!link) return "outdated";
    await ctx.admin.remove(gameSources, { id: link.id });
    return {};
  }
  return invalid(WRONG_CHOICE);
}

/** The photo of an external logo address: the one on file with that address, else a new one (the sync's). */
async function logoPhoto(ctx: ApplyContext, url: string): Promise<number> {
  const [existing] = await ctx.tx.select({ id: photos.id }).from(photos).where(eq(photos.url, url)).limit(1);
  return existing?.id ?? (await ctx.sync.insert(photos, { url, width: null, height: null, createdAt: ctx.now })).id;
}

/** An unknown name of a side: an opponent on file (+ the name variant), a new opponent, or one of our entries. */
async function applyOpponent(ctx: ApplyContext): Promise<ApplyOutcome> {
  const { name, externalId } = ctx.proposal.after as Pick<ObservedSide, "name" | "externalId">;
  const { choice, conn } = ctx;
  if (ctx.proposal.kind === "id_conflict") {
    // The number names one of our entries (the source's club number); a name variant cannot outweigh it, so only "it
    // is that entry" ends the conflict. Any other answer would leave the next run asking the same.
    const { byNumber } = ctx.proposal.before as { byNumber: SideRef };
    if (choice?.kind !== "entry" || byNumber.kind !== "entry" || choice.entryId !== byNumber.entryId) {
      return invalid("Numurs norāda uz mūsu pieteikumu: izvēlieties to pieteikumu vai noraidiet.");
    }
  }
  if (choice?.kind === "opponent") {
    const [opponent] = await ctx.tx.select().from(opponents).where(eq(opponents.id, choice.opponentId)).limit(1);
    if (!opponent) return refuse("missing");
    if (opponent.sportId !== conn.sportId) invalid("Pretinieks ir no cita sporta veida.");
    await addNameAlias(ctx, opponentAliases, opponent.id, opponent.name, name);
    return {};
  }
  if (choice?.kind === "newOpponent") {
    const [same] = await ctx.tx.select({ id: opponents.id }).from(opponents).where(and(eq(opponents.sportId, conn.sportId), eq(opponents.name, name))).limit(1);
    if (same) invalid("Tāds pretinieks jau ir: izvēlieties to.");
    // The logo the question was read with, as the load would write it: written by the sync, so it stays the source's.
    const { logoUrl } = ctx.proposal.after as Partial<ObservedSide>;
    const logoPhotoId = logoUrl && isAllowedLogoUrl(conn, logoUrl) ? await logoPhoto(ctx, logoUrl) : null;
    await ctx.sync.insert(opponents, { sportId: conn.sportId, name, logoPhotoId, createdAt: ctx.now });
    return {};
  }
  if (choice?.kind === "entry") {
    const [entry] = await ctx.tx.select().from(entries).where(eq(entries.id, choice.entryId)).limit(1);
    if (!entry) return refuse("missing");
    if (entry.championshipId !== conn.championshipId) invalid("Šis pieteikums nav šī čempionāta.");
    await addNameAlias(ctx, entryAliases, entry.id, entry.name, name);
    if (externalId !== null) await addNumberAlias(ctx, entryAliases, entry.id, externalId);
    return {};
  }
  return invalid(WRONG_CHOICE);
}

async function applyVenue(ctx: ApplyContext): Promise<ApplyOutcome> {
  const { name } = ctx.proposal.after as { name: string };
  const { choice } = ctx;
  if (choice?.kind === "venue") {
    const [venue] = await ctx.tx.select().from(venues).where(eq(venues.id, choice.venueId)).limit(1);
    if (!venue) return refuse("missing");
    await addNameAlias(ctx, venueAliases, venue.id, venue.name, name);
    return {};
  }
  if (choice?.kind === "newVenue") {
    const [same] = await ctx.tx.select({ id: venues.id }).from(venues).where(eq(venues.name, name)).limit(1);
    if (same) invalid("Tāda vieta jau ir: izvēlieties to.");
    await ctx.sync.insert(venues, { name, address: null, createdAt: ctx.now });
    return {};
  }
  return invalid(WRONG_CHOICE);
}

/** "Which team is ours" (Viola): the team's number and name become the entry's in this source. */
async function applyOurTeam(ctx: ApplyContext): Promise<ApplyOutcome> {
  const { choice } = ctx;
  if (choice?.kind !== "team") return invalid(WRONG_CHOICE);
  const { teams } = ctx.proposal.after as { teams: ObservedSide[] };
  const team = teams.find((candidate) => candidate.externalId === choice.externalId);
  if (!team) return invalid(WRONG_CHOICE);
  const entryId = keyNumber(OUR_TEAM_KEY, ctx.proposal.subjectKey);
  const [entry] = await ctx.tx.select().from(entries).where(eq(entries.id, entryId)).limit(1);
  if (!entry) return refuse("missing");
  await addNumberAlias(ctx, entryAliases, entry.id, choice.externalId);
  await addNameAlias(ctx, entryAliases, entry.id, entry.name, team.name);
  return {};
}

/** "Who is it?" of a row of an entry's roster: the person's name and number, and the roster row when missing. */
async function applyWhoEntry(ctx: ApplyContext): Promise<ApplyOutcome> {
  const entryId = keyNumber(WHO_ENTRY_KEY, ctx.proposal.subjectKey);
  const { content } = ctx.proposal.after as { content: ObservedRosterRow };
  await requireReferences(ctx.tx, (refs) => refs.entries.add(entryId));
  const playerId = await resolvePlayer(ctx);
  await rememberPlayer(ctx, playerId, content.name, content.personId);
  const [row] = await ctx.tx.select({ id: entryRosters.id }).from(entryRosters)
    .where(and(eq(entryRosters.entryId, entryId), eq(entryRosters.playerId, playerId))).limit(1);
  if (!row) await ctx.sync.insert(entryRosters, { entryId, playerId, number: null, position: content.position, createdAt: ctx.now });
  return { answer: { personId: playerId, side: null } };
}

type ProtocolQuestionParts = { gameId: number; content: RowContent; deferred: DeferredRow | null; occurrence: Occurrence; version: number | null };

function protocolQuestion(proposal: StoredProposal, gameId: number): ProtocolQuestionParts {
  const after = proposal.after as { content: RowContent; deferred: DeferredRow | null };
  const before = proposal.before as { version: number | null; occurrence: Occurrence };
  return { gameId, content: after.content, deferred: after.deferred ?? null, occurrence: before.occurrence, version: before.version };
}

/**
 * The stored event row a "who is it?" question about an event is about. Occurrence `n` counts, in source order, the
 * rows of this protocol version with the same content, rows already bound by earlier answers included (their text is
 * gone, but their answer names the person). With the protocol untouched since the question's version the n-th such row
 * is taken, and it must still be unbound. After another replacement, or a manual edit of the protocol (the admin may
 * have bound one of the rows by hand), only one unbound row with this content may match. Otherwise null.
 */
async function findEventRow(ctx: ApplyContext, question: ProtocolQuestionParts, current: ProtocolState) {
  const { content, occurrence, gameId } = question;
  const second = occurrence.role === "second";
  const rows = (await ctx.tx.select().from(gameEvents).where(eq(gameEvents.gameId, gameId)).orderBy(asc(gameEvents.sequence), asc(gameEvents.id)))
    .filter((row) => row.kind === content.kind && row.side === content.side && row.minute === (content.minute ?? null)
      && row.addedMinutes === (content.addedMinutes ?? null) && row.second === (content.second ?? null));
  const stored = await ctx.tx.select().from(syncProposals).where(and(eq(syncProposals.gameId, gameId), eq(syncProposals.status, "applied")));
  // An answer given when there were more rows of this content than now was about rows that are not all here any more.
  // A row the source named itself holds that person, whatever was answered for its place.
  const named = occurrence.named ?? {};
  const answers = answersOf(gameId, stored.map(toStoredProposal)).who.get(rowsKey(occurrence)) ?? new Map();
  const answered = [
    ...[...answers]
      .filter(([n, answer]) => !(n in named) && (occurrence.of === undefined || answer.of <= occurrence.of) && answerHolds(answers, n, occurrence.of, named))
      .map(([, answer]) => answer.value),
    ...Object.values(named),
  ];
  const personOf = (row: typeof rows[number]) => (second ? row.secondPlayerId : row.playerId);
  const nameOf = (row: typeof rows[number]) => (second ? row.secondPlayerName : row.playerName);
  const unbound = (row: typeof rows[number]) => personOf(row) === null && nameKey(nameOf(row) ?? "") === nameKey(content.name ?? "");
  const remaining = [...answered];
  const same = rows.filter((row) => {
    if (unbound(row)) return true;
    const person = personOf(row);
    const at = person === null || nameOf(row) !== null ? -1 : remaining.indexOf(person);
    if (at < 0) return false;
    remaining.splice(at, 1);
    return true;
  });
  if (current.version === question.version && !current.manual) {
    const row = same[occurrence.n];
    return row !== undefined && unbound(row) ? row : null;
  }
  const free = same.filter(unbound);
  return free.length === 1 ? free[0] : null;
}

type ProtocolState = { version: number | null; manual: boolean };

async function protocolNow(ctx: ApplyContext, gameId: number): Promise<ProtocolState> {
  const row = await gameRow(ctx.tx, gameId);
  if (!row) return refuse("missing");
  const known = await readKnownGame(ctx.tx, row);
  return { version: known.protocolVersion, manual: known.protocolManual };
}

/**
 * Earlier answers for a place the source has since named as somebody else (`named`, shown when this question was asked)
 * are no longer used: they would contradict it for good, and must not come back should the source drop the name again.
 */
async function dropContradicted(ctx: ApplyContext, gameId: number, occurrence: Occurrence): Promise<void> {
  if (!occurrence.named) return;
  const prefix = `who:game:${gameId}|${rowsKey(occurrence)}|`;
  const applied = await ctx.tx.select().from(syncProposals).where(and(eq(syncProposals.gameId, gameId), eq(syncProposals.status, "applied")));
  for (const row of applied) {
    if (!row.subjectKey.startsWith(prefix)) continue;
    const person = occurrence.named[row.subjectKey.slice(prefix.length)];
    if (person === undefined || toStoredProposal(row).answerPersonId === person) continue;
    await ctx.admin.service.update(syncProposals).set({ status: "outdated", resolvedAt: ctx.now }).where(eq(syncProposals.id, row.id));
  }
}

/**
 * Whether the row waiting in a question is the one the question shows: the answer is given to what is shown, so a
 * question holding another row (an earlier load mixed the two sides of a line-up row) is not applied.
 */
function isRowOf(content: RowContent, deferred: DeferredRow): boolean {
  const name = deferred.rowKind === "event" ? deferred.row.playerName : deferred.row.name;
  return content.rowKind === deferred.rowKind && content.side === deferred.row.side && nameKey(content.name ?? "") === nameKey(name ?? "")
    && (deferred.rowKind !== "lineup" || (content.number ?? null) === deferred.row.number);
}

/**
 * "Who is it?" of a protocol row. An event row is stored with the name as text: the answer binds it. A line-up or
 * staff row cannot be stored without its person: it waits in the question (deferred) and the answer creates it. A row
 * of an older protocol version (replaced since) makes the question outdated.
 */
async function applyWhoGame(ctx: ApplyContext): Promise<ApplyOutcome> {
  const question = protocolQuestion(ctx.proposal, keyNumber(WHO_GAME_KEY, ctx.proposal.subjectKey));
  const { content, deferred, gameId } = question;
  const current = await protocolNow(ctx, gameId);
  if (content.rowKind === "event") {
    const row = await findEventRow(ctx, question, current);
    if (!row) return "outdated";
    const playerId = await resolvePlayer(ctx);
    const values = question.occurrence.role === "second" ? { secondPlayerId: playerId, secondPlayerName: null } : { playerId, playerName: null };
    await ctx.sync.update(gameEvents, { id: row.id }, values);
    await dropContradicted(ctx, gameId, question.occurrence);
    await rememberPlayer(ctx, playerId, content.name, content.personId);
    return { answer: { personId: playerId, side: null } };
  }
  if (deferred === null || current.version !== question.version || !isRowOf(content, deferred)) return "outdated";
  if (deferred.rowKind === "lineup") {
    const playerId = await resolvePlayer(ctx);
    const [taken] = await ctx.tx.select({ id: gameLineups.id }).from(gameLineups)
      .where(and(eq(gameLineups.gameId, gameId), eq(gameLineups.playerId, playerId))).limit(1);
    if (taken) throw new LineupTaken();
    const { side, number, isStarter, isCaptain, isGoalkeeper } = deferred.row;
    await ctx.sync.insert(gameLineups, { gameId, side, playerId, number, isStarter, isCaptain, isGoalkeeper, createdAt: ctx.now });
    await rememberPlayer(ctx, playerId, deferred.row.name, deferred.row.personId);
    return { answer: { personId: playerId, side: null } };
  }
  if (deferred.rowKind === "staff") {
    const staffId = await resolveStaff(ctx);
    const { side, roleText } = deferred.row;
    // The same person named twice on one side is one row (as the sync stores it).
    const [taken] = await ctx.tx.select({ id: gameStaff.id }).from(gameStaff)
      .where(and(eq(gameStaff.gameId, gameId), eq(gameStaff.side, side), eq(gameStaff.staffId, staffId))).limit(1);
    if (!taken) await ctx.sync.insert(gameStaff, { gameId, side, staffId, roleText, createdAt: ctx.now });
    const [member] = await ctx.tx.select({ name: staff.name }).from(staff).where(eq(staff.id, staffId)).limit(1);
    await addNameAlias(ctx, staffAliases, staffId, member.name, deferred.row.name);
    return { answer: { personId: staffId, side: null } };
  }
  return invalid(WRONG_CHOICE);
}

/** "Which side?" of an event the source gave without one: the event is created on that side (with our player, if named). */
async function applySide(ctx: ApplyContext): Promise<ApplyOutcome> {
  const { choice } = ctx;
  if (choice?.kind !== "side") return invalid(WRONG_CHOICE);
  const question = protocolQuestion(ctx.proposal, keyNumber(/^side:game:(\d+)\|/, ctx.proposal.subjectKey));
  const { deferred, gameId } = question;
  if (deferred?.rowKind !== "event" || !isRowOf(question.content, deferred) || (await protocolNow(ctx, gameId)).version !== question.version) return "outdated";
  const game = (await gameRow(ctx.tx, gameId))!;
  const playsFor = authorSide(deferred.row.kind, choice.side);
  const ours = (playsFor === "home" ? game.homeEntryId : game.awayEntryId) !== null;
  if (choice.playerId !== null) {
    if (!ours) invalid("Pretinieka pusē spēlētāju neizvēlas: vārds paliek teksts.");
    await requireReferences(ctx.tx, (refs) => refs.players.add(choice.playerId!));
  }
  const { row } = deferred;
  const named = ours && choice.playerId !== null;
  await ctx.sync.insert(gameEvents, {
    gameId, kind: row.kind, side: choice.side, playerId: named ? choice.playerId : null, playerName: named ? null : row.playerName,
    secondPlayerId: null, secondPlayerName: row.secondPlayerName, minute: row.minute, addedMinutes: row.addedMinutes,
    second: row.second, sequence: row.sequence, createdAt: ctx.now,
  });
  if (named) await rememberPlayer(ctx, choice.playerId!, row.playerName, null);
  return { answer: { personId: choice.playerId, side: choice.side } };
}

const isSideRef = (side: SideMatch): side is Extract<SideMatch, { kind: "entry" | "opponent" }> => side.kind === "entry" || side.kind === "opponent";

/** Connections of these observations that are turned off: no link is written for them. */
async function enabledSources(executor: Executor, observations: readonly ObservationSummary[]): Promise<Set<number>> {
  const ids = [...new Set(observations.map((observation) => observation.sourceId))];
  return new Set((await readConnections(executor, ids)).filter((conn) => conn.enabled).map((conn) => conn.sourceId));
}

/**
 * Links of the observations to a game: added, or the number filled in / replaced; written as each one's connection.
 * A connection turned off meanwhile gets no link (it no longer speaks for the game). Returns how many rows changed.
 */
async function linkObservations(ctx: ApplyContext, gameId: number, observations: readonly ObservationSummary[]): Promise<number> {
  const enabled = await enabledSources(ctx.tx, observations);
  let written = 0;
  for (const observation of observations) {
    if (!enabled.has(observation.sourceId)) continue;
    const writer = ctx.sync.as({ actor: "sync", sourceId: observation.sourceId });
    const [link] = await ctx.tx.select().from(gameSources)
      .where(and(eq(gameSources.gameId, gameId), eq(gameSources.sourceId, observation.sourceId))).limit(1);
    if (!link) {
      await writer.insert(gameSources, {
        gameId, sourceId: observation.sourceId, externalId: observation.externalId, url: observation.protocolUrl, lastSeenAt: ctx.now, createdAt: ctx.now,
      });
      await forgetLinkedNumbers(ctx.sync.service, ctx.tx, [observation]);
      written += 1;
    } else if (observation.externalId !== null && link.externalId !== observation.externalId) {
      await writer.update(gameSources, { id: link.id }, { externalId: observation.externalId });
      await forgetLinkedNumbers(ctx.sync.service, ctx.tx, [observation]);
      written += 1;
    }
  }
  return written;
}

/** Whether a number of these observations already belongs to a game (other than `except`): the question is out of date. */
async function numberTaken(executor: Executor, observations: readonly ObservationSummary[], except: number | null): Promise<boolean> {
  for (const observation of observations) {
    if (observation.externalId === null) continue;
    const [taken] = await executor.select({ gameId: gameSources.gameId }).from(gameSources)
      .where(and(eq(gameSources.sourceId, observation.sourceId), eq(gameSources.externalId, observation.externalId))).limit(1);
    if (taken && taken.gameId !== except) return true;
  }
  return false;
}

function sideColumn(side: SideRef, at: "home" | "away") {
  const entry = at === "home" ? games.homeEntryId : games.awayEntryId;
  const opponent = at === "home" ? games.homeOpponentId : games.awayOpponentId;
  return side.kind === "entry" ? eq(entry, side.entryId) : eq(opponent, side.opponentId);
}

/**
 * Games of the observation's date with its sides (either way round) other than `known`: as in the sync's own check
 * before creating a game, one that appeared since the question was asked makes it out of date.
 */
async function otherSameDayGame(executor: Executor, observation: ObservationSummary, known: readonly number[]): Promise<boolean> {
  const [home, away] = observation.sides;
  if (!isSideRef(home) || !isSideRef(away)) return false;
  const rows = await executor.select({ id: games.id }).from(games).where(and(
    eq(games.date, observation.date),
    or(and(sideColumn(home, "home"), sideColumn(away, "away")), and(sideColumn(away, "home"), sideColumn(home, "away"))),
  ));
  return rows.some((row) => !known.includes(row.id));
}

/**
 * A new game from one observation, written as the sync of that observation's connection: sides and venue as matched,
 * the date and time of the source. A time or venue the admin typed (the source gives none) is recorded as the admin's
 * for that column only, so the sync keeps following the source for every other field. Score and protocol come with the
 * next run, as for any new game.
 */
async function createGame(ctx: ApplyContext, observation: ObservationSummary, typed: { time?: string; venueId?: number }): Promise<number> {
  const [home, away] = observation.sides;
  if (!isSideRef(home) || !isSideRef(away)) return invalid("Vispirms atbildiet, kas ir abas komandas.");
  const venueId = typed.venueId ?? observation.venueId;
  const startTime = typed.time ?? observation.time;
  if (venueId === null) return invalid("Norādiet, kur notiek spēle.");
  if (startTime === null) return invalid("Norādiet spēles laiku.");
  if (!(await enabledSources(ctx.tx, [observation])).has(observation.sourceId)) return refuse("disabled");
  await requireReferences(ctx.tx, (refs) => {
    for (const side of [home, away]) {
      if (side.kind === "entry") refs.entries.add(side.entryId);
      else refs.opponents.add(side.opponentId);
    }
    refs.venues.add(venueId);
  });
  const row = await ctx.sync.as({ actor: "sync", sourceId: observation.sourceId }).insert(games, {
    homeEntryId: home.kind === "entry" ? home.entryId : null, homeOpponentId: home.kind === "opponent" ? home.opponentId : null,
    awayEntryId: away.kind === "entry" ? away.entryId : null, awayOpponentId: away.kind === "opponent" ? away.opponentId : null,
    venueId, date: observation.date, startTime, endTime: null, homeScore: null, awayScore: null, extraTime: false,
    homePenalties: null, awayPenalties: null, status: observation.status === "postponed" ? "postponed" : "normal",
    round: null, playersPerSide: null, periods: null, periodMinutes: null, attendance: null, notes: null, createdAt: ctx.now,
  });
  const typedColumns = [...(typed.time !== undefined ? ["startTime" as const] : []), ...(typed.venueId !== undefined ? ["venueId" as const] : [])];
  if (typedColumns.length > 0) await ctx.admin.recordSet(games, { id: row.id }, typedColumns);
  return row.id;
}

/** A game of "is it this game?" as it was when asked; an older question kept no sides. */
type Candidate = { gameId: number; date: string; time: string; venueId: number; home?: SideRef; away?: SideRef };

function isAsShown(row: GameRow, { date, time, venueId, home, away }: Candidate): boolean {
  return row.date === date && row.startTime === time && row.venueId === venueId
    && (home === undefined || sameCanonical(storedSide(row.homeEntryId, row.homeOpponentId), home))
    && (away === undefined || sameCanonical(storedSide(row.awayEntryId, row.awayOpponentId), away));
}

/**
 * "Yes, it is this game": the links, and for an observation without a number whose time differs from the game's,
 * that time (as the connection's sync; not over a time the admin set), so the next run finds the game by date, time
 * and link. An answer that would change nothing is refused: the next run would only ask the same again.
 */
async function applySameGame(ctx: ApplyContext, candidate: Candidate, observations: readonly ObservationSummary[]): Promise<ApplyOutcome> {
  const { gameId } = candidate;
  const row = await gameRow(ctx.tx, gameId);
  if (!row) return refuse("missing");
  // The "yes" was given to the game as the question showed it.
  if (!isAsShown(row, candidate)) return "outdated";
  if (await numberTaken(ctx.tx, observations, gameId)) return "outdated";
  let written = await linkObservations(ctx, gameId, observations);
  const numberless = observations.find((observation) => observation.externalId === null && observation.time !== null && observation.time !== row.startTime);
  if (numberless) {
    const known = await readKnownGame(ctx.tx, row);
    // A time the admin set stays; the next run then takes the game by that manual time (group.ts).
    if (!known.manualFields.includes("startTime")) {
      await ctx.sync.as({ actor: "sync", sourceId: numberless.sourceId }).update(games, { id: gameId }, { startTime: numberless.time! });
      written += 1;
    }
  }
  if (written === 0) return invalid("Atbilde «jā» neko nemainītu: šī spēle jau ir sasaistīta. Noraidiet vai labojiet spēli.");
  return {};
}

/**
 * Questions about a game the sync could not place: "is it this game?" (yes → the link; the next run turns a game the
 * source lists the other way round, group.ts), and the new-game questions (the game is created from the chosen
 * observation). A number of the observation linked meanwhile, or another game of that date and sides, makes the
 * question outdated.
 */
async function applyNewGame(ctx: ApplyContext): Promise<ApplyOutcome> {
  const { proposal, choice } = ctx;
  const { observations } = proposal.after as { observations: ObservationSummary[] };
  const asked = proposal.kind === "same_game" ? (proposal.before as { candidates: Candidate[] }).candidates : [];
  const candidates = asked.map((candidate) => candidate.gameId);
  if (choice?.kind === "sameGame" && proposal.kind === "same_game") {
    const candidate = asked.find((other) => other.gameId === choice.gameId);
    return candidate ? applySameGame(ctx, candidate, observations) : invalid(WRONG_CHOICE);
  }
  if (choice?.kind !== "newGame") return invalid(WRONG_CHOICE);
  if (await numberTaken(ctx.tx, observations, null)) return "outdated";
  // A number the admin deleted (sync_ignored_games) gets no new game; «Atgriezt» first.
  if ((await rememberedNumbersOf(ctx.tx, observations)).length > 0) return "outdated";
  let observation = observations[0];
  let typed: { time?: string; venueId?: number } = {};
  if (proposal.kind === "new_game_variant") {
    const picked = observations.find((candidate) => candidate.sourceId === choice.sourceId);
    if (!picked) return invalid("Izvēlieties viena pieslēguma variantu.");
    observation = picked;
  } else if (proposal.kind === "no_time") {
    if (choice.time === undefined) return invalid("Norādiet spēles laiku.");
    // Everything the source does not give is asked on the one card; the venue it does give is not the admin's to type.
    typed = { time: choice.time, ...(observation.venueId === null && choice.venueId !== undefined ? { venueId: choice.venueId } : {}) };
  } else if (proposal.kind === "no_venue") {
    if (choice.venueId === undefined) return invalid("Norādiet, kur notiek spēle.");
    typed = { venueId: choice.venueId };
  }
  if (await otherSameDayGame(ctx.tx, observation, candidates)) return "outdated";
  const gameId = await createGame(ctx, observation, typed);
  await linkObservations(ctx, gameId, observations);
  return {};
}

/**
 * A new logo of an opponent whose logo the admin set: the source's address as a photo with the external address,
 * written as the sync. Only an address the connection itself may use (https on the source's host, registry.ts): the
 * address stays in the proposal's "was / becomes" and in `photos`, nowhere else (requirement 14).
 */
async function applyLogo(ctx: ApplyContext): Promise<ApplyOutcome> {
  const url = ctx.proposal.after;
  if (typeof url !== "string" || !isAllowedLogoUrl(ctx.conn, url)) return refuse("address");
  const name = ctx.proposal.subjectKey.match(OPPONENT_KEY)?.[1];
  const opponent = name === undefined ? undefined : await opponentLogo(ctx.tx, ctx.conn.sportId, name);
  if (!opponent) return refuse("missing");
  await ctx.sync.update(opponents, { id: opponent.id }, { logoPhotoId: await logoPhoto(ctx, url) });
  return {};
}

async function applyKind(ctx: ApplyContext): Promise<ApplyOutcome> {
  const { kind, subjectKey } = ctx.proposal;
  if (FIELD_KINDS.has(kind)) return applyField(ctx);
  if (NEW_GAME_KINDS.has(kind)) return applyNewGame(ctx);
  switch (kind) {
    case "protocol_changed": return applyProtocolChanged(ctx);
    case "game_missing": return applyGameMissing(ctx);
    case "unknown_opponent": case "looks_like_us": case "id_conflict": return applyOpponent(ctx);
    case "unknown_venue": return applyVenue(ctx);
    case "our_team_unknown": return applyOurTeam(ctx);
    case "unknown_person": return WHO_ENTRY_KEY.test(subjectKey) ? applyWhoEntry(ctx) : applyWhoGame(ctx);
    case "side_unknown": return applySide(ctx);
    case "logo_manual": return applyLogo(ctx);
    // «It is one game», about identical rows only: nothing is written now — the applied question itself is what the next
    // loads read (group.ts).
    case "same_time": return (ctx.proposal.before as { identical?: boolean } | null)?.identical ? {} : refuse("unsupported");
    // Rows that differ at one time, "missing from the roster", "read again": nothing to apply, only to reject.
    default: return refuse("unsupported");
  }
}

// ---------------------------------------------------------------------------
// The steps
// ---------------------------------------------------------------------------

type Action = { mode: "apply"; choice?: Choice } | { mode: "reject" };
type StepResult = { ok: true; leftOpen?: LeftOpen[] } | { stale: { current: ProposalView | null } };

async function closeAs(writer: AuditWriter, id: number, status: "applied" | "rejected" | "outdated", now: number, afterJson?: string) {
  await writer.service.update(syncProposals).set({ status, resolvedAt: now, ...(afterJson === undefined ? {} : { afterJson }) })
    .where(and(eq(syncProposals.id, id), eq(syncProposals.status, "open")));
}

async function markOutdated(writer: AuditWriter, id: number, now: number): Promise<StepResult> {
  await closeAs(writer, id, "outdated", now);
  return { stale: { current: viewOf((await readRow(writer.tx, id))!) } };
}

/** One answer inside the caller's transaction (steps 1–5 above). */
async function answerOne(writer: AuditWriter, proposalId: number, version: string, action: Action, now: number): Promise<StepResult> {
  const { tx } = writer;
  const row = await readRow(tx, proposalId);
  if (!row) return { stale: { current: null } };
  if (row.status !== "open" || proposalVersion(row) !== version) return { stale: { current: viewOf(row) } };
  const proposal = toStoredProposal(row);
  const [conn] = await readConnections(tx, [proposal.sourceId]);
  if (!(await matchesBefore(tx, proposal, conn))) return markOutdated(writer, proposalId, now);
  if (action.mode === "reject") {
    // Only the status: `after_json` is what the sync compares a new draft with, so it must stay as the admin saw it.
    await closeAs(writer, proposalId, "rejected", now);
    await writer.recordClick(syncProposals, { id: proposalId }, "update", { status: "open" }, { status: "rejected" });
    return { ok: true };
  }
  if (!conn.enabled) refuse("disabled");
  const ctx: ApplyContext = {
    admin: writer.as({ actor: "admin" }), sync: writer.as({ actor: "sync", sourceId: proposal.sourceId }), tx, proposal, conn,
    choice: action.choice, now,
  };
  const outcome = await applyKind(ctx);
  if (outcome === "outdated") return markOutdated(writer, proposalId, now);
  const afterJson = outcome.answer === undefined ? undefined : canonicalJson({ ...(proposal.after as object), answer: outcome.answer });
  await closeAs(writer, proposalId, "applied", now, afterJson);
  await settleSiblings(writer, proposal, conn, now);
  return { ok: true };
}

/**
 * The other open questions about the person this one asks about (same-person.ts), of those the admin's screen showed and
 * as it showed them: one asked or changed since is left for the admin to see. None for every other question.
 */
async function samePersonOf(tx: AuditWriter["tx"], proposalId: number, seen: readonly SeenQuestion[] = []): Promise<number[]> {
  if (seen.length === 0) return [];
  const row = await readRow(tx, proposalId);
  if (!row || row.status !== "open" || row.kind !== "unknown_person") return [];
  const open = await tx.select().from(syncProposals)
    .where(and(eq(syncProposals.sourceId, row.sourceId), eq(syncProposals.kind, "unknown_person"), eq(syncProposals.status, "open")));
  const group = samePersonGroups(await withEntries(tx, open.map(toStoredProposal))).find((ids) => ids.includes(proposalId)) ?? [];
  const asShown = new Set(open.filter((other) => seen.some((item) => item.proposalId === other.id && item.version === proposalVersion(other))).map((other) => other.id));
  return group.filter((id) => id !== proposalId && asShown.has(id));
}

/**
 * One answer for a person: the question the admin answered, then every other question about the same person — bound to
 * the same record (never one new record per appearance), or rejected with it. One of the others that went out of date
 * is closed as such and does not hold the answer back; one whose game already has the player in its line-up stays open
 * and is reported; any other refusal rolls the whole answer back, as does any refusal of the answered question itself.
 */
async function answerPerson(
  writer: AuditWriter, proposalId: number, version: string, action: Action, others: readonly number[], now: number,
): Promise<StepResult> {
  const result = await answerOne(writer, proposalId, version, action, now);
  if (!("ok" in result) || others.length === 0) return result;
  const head = toStoredProposal((await readRow(writer.tx, proposalId))!);
  const personId = head.answerPersonId!;
  const same: Action = action.mode === "reject" ? action : {
    mode: "apply",
    choice: answerPersonTableOf(head) === "staff" ? { kind: "staff", staffId: personId } : { kind: "player", playerId: personId },
  };
  const leftOpen: LeftOpen[] = [];
  for (const id of others) {
    const row = await readRow(writer.tx, id);
    if (row?.status !== "open") continue;
    try {
      await answerOne(writer, id, proposalVersion(row), same, now);
    } catch (error) {
      if (!(error instanceof LineupTaken)) throw error;
      leftOpen.push({ proposalId: id, gameId: keyNumber(WHO_GAME_KEY, row.subjectKey) });
    }
  }
  return leftOpen.length === 0 ? result : { ok: true, leftOpen };
}

const NAMED_KINDS = new Set<ProposalKind>(["unknown_opponent", "unknown_venue"]);

/**
 * One answer settles the same question of the other connections: an open proposal of the same kind and key (an unknown
 * opponent or venue: of the same name, in the same sport, however each source types its key) closes as 'outdated' in
 * the same transaction, so the card does not come back for another connection. Two exceptions: a disagreement of
 * connections, whose other values were already rejected by the answer itself, and a game gone from the source or
 * repeated in a list, asked connection by connection (removing one link or merging one list's rows says nothing about
 * another).
 */
async function settleSiblings(writer: AuditWriter, proposal: StoredProposal, conn: Connection, now: number): Promise<void> {
  if (proposal.kind === "sources_disagree" || proposal.kind === "game_missing" || proposal.kind === "same_time") return;
  const open = await writer.tx.select().from(syncProposals).where(and(eq(syncProposals.kind, proposal.kind), eq(syncProposals.status, "open"), ne(syncProposals.id, proposal.id)));
  const named = NAMED_KINDS.has(proposal.kind);
  const sportOf = named ? new Map((await readConnections(writer.tx, [...new Set(open.map((row) => row.sourceId))])).map((other) => [other.sourceId, other.sportId])) : new Map<number, number>();
  const nameOf = (after: unknown) => (after as { name?: string } | null)?.name;
  const siblings = open.filter((row) => (named
    ? sportOf.get(row.sourceId) === conn.sportId && nameOf(toStoredProposal(row).after) === nameOf(proposal.after) && nameOf(proposal.after) !== undefined
    : row.subjectKey === proposal.subjectKey));
  for (const sibling of siblings) await closeAs(writer, sibling.id, "outdated", now);
}

function refusalOf(error: unknown): Exclude<AnswerResult, { ok: true } | { stale: unknown }> | null {
  if (error instanceof AnswerStop) return error.result;
  // A row the answer points at vanished between the checks and the statement, or the game itself is gone.
  if (isForeignKeyError(error) || error instanceof RowNotFoundError) return { refused: "missing" };
  return null;
}

async function inTransaction<Result>(options: AnswerOptions, work: (writer: AuditWriter, now: number) => Promise<Result>): Promise<Result> {
  const now = (options.now ?? Date.now)();
  return withWrite({ actor: "admin", userId: options.userId, afterCommit: options.afterCommit }, (writer) => work(writer, now), options.db ?? db);
}

type AnswerInput = { proposalId: number; version: string; samePerson?: readonly SeenQuestion[] };

async function answer(input: AnswerInput, action: Action, options: AnswerOptions): Promise<AnswerResult> {
  try {
    return await inTransaction(options, async (writer, now) =>
      answerPerson(writer, input.proposalId, input.version, action, await samePersonOf(writer.tx, input.proposalId, input.samePerson), now));
  } catch (error) {
    const refusal = refusalOf(error);
    if (refusal) return refusal;
    throw error;
  }
}

/** "Apply" ("Piemērot") of one proposal, with the admin's choice where the question needs one. */
export async function applyProposal(input: AnswerInput & { choice?: Choice }, options: AnswerOptions): Promise<AnswerResult> {
  const error = choiceError(input.choice);
  if (error !== null) return { error };
  return answer(input, { mode: "apply", choice: input.choice }, options);
}

/** "Reject" ("Noraidīt") of one proposal: only its status changes. */
export function rejectProposal(input: AnswerInput, options: AnswerOptions): Promise<AnswerResult> {
  return answer(input, { mode: "reject" }, options);
}

class StaleBatch extends Error {
  constructor(readonly ids: number[]) {
    super("Some answers are stale.");
    this.name = "StaleBatch";
  }
}

type BatchItem = { id: number; version: string; action: Action; samePerson?: readonly SeenQuestion[] };
type BatchInput = {
  answers: Readonly<Record<number, Choice>>; versions: Readonly<Record<number, string>>;
  /** For a person's question: the other questions its row showed. */
  samePerson?: Readonly<Record<number, readonly SeenQuestion[]>>;
};

/**
 * One transaction for several answers, all or nothing. Any stale answer (or a proposal gone out of date) writes
 * nothing; those that went out of date are then marked so in a short transaction of their own, and the screen gets
 * every stale proposal as it is now.
 */
async function runBatch(items: readonly BatchItem[], options: AnswerOptions): Promise<AnswersResult> {
  let current = 0;
  try {
    const applied = await inTransaction(options, async (writer, now) => {
      const stale: number[] = [];
      const leftOpen: LeftOpen[] = [];
      // Who belongs to whom is settled before the first answer, as the page showed it: an answer closes questions, and
      // what is left must not regroup in the middle of a batch.
      const others = new Map<number, number[]>();
      for (const item of items) others.set(item.id, await samePersonOf(writer.tx, item.id, item.samePerson));
      for (const item of items) {
        current = item.id;
        const result = await answerPerson(writer, item.id, item.version, item.action, others.get(item.id)!, now);
        if ("stale" in result) stale.push(item.id);
        else leftOpen.push(...result.leftOpen ?? []);
      }
      if (stale.length > 0) throw new StaleBatch(stale);
      return { applied: items.length, ...(leftOpen.length === 0 ? {} : { leftOpen }) };
    });
    return { ok: applied };
  } catch (error) {
    if (error instanceof StaleBatch) return { stale: { current: await markStale(items.filter((item) => error.ids.includes(item.id)), options) } };
    const refusal = refusalOf(error);
    if (refusal) return { ...refusal, proposalId: current };
    throw error;
  }
}

/**
 * "Saglabāt" of the questions screen: every answer in one transaction, all or nothing (see runBatch). Proposals
 * without an answer stay open.
 */
export async function applyAnswers(input: BatchInput, options: AnswerOptions): Promise<AnswersResult> {
  const ids = Object.keys(input.answers).map(Number).sort((a, b) => a - b);
  for (const id of ids) {
    const error = choiceError(input.answers[id]);
    if (error !== null) return { error, proposalId: id };
  }
  return runBatch(ids.map((id) => ({
    id, version: input.versions[id] ?? "", action: { mode: "apply" as const, choice: input.answers[id] }, samePerson: input.samePerson?.[id],
  })), options);
}

/**
 * "Noraidīt" of a card that stands for the same question of several connections: each proposal is rejected with its
 * own version, all in one transaction (a stale one rejects nothing).
 */
export function rejectProposals(input: { items: readonly AnswerInput[] }, options: AnswerOptions): Promise<AnswersResult> {
  const items = [...input.items].sort((a, b) => a.proposalId - b.proposalId);
  return runBatch(items.map((item) => ({ id: item.proposalId, version: item.version, action: { mode: "reject" as const }, samePerson: item.samePerson })), options);
}

/**
 * "Open again" ("Atvērt no jauna") of a rejected proposal: it is open as it was, and so are the same questions of
 * other connections rejected by the same click (a disagreement's values are rejected one at a time). Nothing else
 * changes; the next run refreshes it or closes it as out of date.
 */
export async function reopenProposal(input: { proposalId: number; version: string }, options: AnswerOptions): Promise<AnswerResult> {
  return inTransaction(options, async (writer, now): Promise<AnswerResult> => {
    const row = await readRow(writer.tx, input.proposalId);
    if (!row) return { stale: { current: null } };
    if (row.status !== "rejected" || proposalVersion(row) !== input.version) return { stale: { current: viewOf(row) } };
    const sameClick = row.kind === "sources_disagree" || row.resolvedAt === null ? [row] : await writer.tx.select().from(syncProposals).where(and(
      eq(syncProposals.kind, row.kind), eq(syncProposals.status, "rejected"), eq(syncProposals.resolvedAt, row.resolvedAt),
    ));
    // A person's questions were rejected together (answerPerson), so they come back together.
    const person = new Set(samePersonGroups(await withEntries(writer.tx, sameClick.map(toStoredProposal))).find((ids) => ids.includes(row.id)));
    const together = sameClick.filter((item) => item.id === row.id || item.subjectKey === row.subjectKey || person.has(item.id));
    const enabled = new Set((await readConnections(writer.tx, together.map((item) => item.sourceId)))
      .filter((conn) => conn.enabled).map((conn) => conn.sourceId));
    // A turned-off connection's questions are not listed, so opening one would only hide it.
    if (!enabled.has(row.sourceId)) return { refused: "disabled" };
    for (const item of together) {
      if (!enabled.has(item.sourceId)) continue;
      const [open] = await writer.tx.select({ id: syncProposals.id }).from(syncProposals).where(and(
        eq(syncProposals.sourceId, item.sourceId), eq(syncProposals.subjectKey, item.subjectKey), eq(syncProposals.kind, item.kind),
        eq(syncProposals.status, "open"),
      )).limit(1);
      // The question was asked again meanwhile (the source's content changed): that one stands.
      if (open) continue;
      await writer.service.update(syncProposals).set({ status: "open", resolvedAt: null, lastSeenAt: now }).where(eq(syncProposals.id, item.id));
      await writer.recordClick(syncProposals, { id: item.id }, "update", { status: "rejected" }, { status: "open" });
    }
    return { ok: true };
  });
}

class RollBack extends Error {}

/**
 * After a rolled back batch: each stale answer is tried again alone. One that goes out of date on its own (its data
 * changed, its row is gone from the protocol) keeps that mark; anything else is rolled back again. Every stale proposal
 * is returned as it is now.
 */
async function markStale(items: readonly BatchItem[], options: AnswerOptions): Promise<ProposalView[]> {
  const views: ProposalView[] = [];
  for (const item of items) {
    try {
      await inTransaction({ ...options, afterCommit: () => {} }, async (writer, now) => {
        const result = await answerOne(writer, item.id, item.version, item.action, now);
        if ("ok" in result || result.stale.current?.status !== "outdated") throw new RollBack();
      });
    } catch (error) {
      if (!(error instanceof RollBack) && refusalOf(error) === null) throw error;
    }
    const row = await readRow(options.db ?? db, item.id);
    if (row) views.push(viewOf(row));
  }
  return views;
}
