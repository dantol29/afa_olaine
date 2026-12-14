// Keys of the sync's questions and proposals ("what about"), the content hash of a protocol row and its occurrence
// number. Only this module builds them: a question found again in the next run must get the very same key, or it is
// asked twice. Pure.
import { nameKey } from "@/lib/player-import";
import { versionOf } from "@/lib/preview/version";
import type {
  NewGameKey, Occurrence, ProposalDraft, ProposalKind, Side, SideMatch, SideRef, SourceType, SweepScope,
} from "@/lib/sync/types";

export { PROPOSAL_KINDS } from "@/lib/sync/types";

/** JSON with object keys in a fixed (sorted) order, so equal values always give equal text. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value instanceof Map) return sortKeys(Object.fromEntries(value));
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, sortKeys((value as Record<string, unknown>)[key])]));
  }
  return value;
}

/** Equal for the sync: compared as canonical JSON (undefined and null are the same "nothing"). */
export function sameCanonical(a: unknown, b: unknown): boolean {
  return canonicalJson(a ?? null) === canonicalJson(b ?? null);
}

/** The text of a side in a key: our entry, an opponent, or the name as the source wrote it. */
export function sideKeyPart(side: SideMatch, name: string): string {
  if (side.kind === "entry") return `e${side.entryId}`;
  if (side.kind === "opponent") return `o${side.opponentId}`;
  return `?${nameKey(name)}`;
}

export function sidesKeyPart(sides: [SideMatch, SideMatch], names: [string, string]): string {
  return `${sideKeyPart(sides[0], names[0])}-${sideKeyPart(sides[1], names[1])}`;
}

export const gameFieldKey = (gameId: number, field: string) => `game:${gameId}|${field}`;
export const gameMissingKey = (gameId: number) => gameFieldKey(gameId, "missing");
/** A new game: by its number in the source, otherwise by date, time (empty when unknown) and sides. */
export function newGameKey(game: { sourceType: SourceType; externalId: string | null; date: string; time: string | null }, sides: string): string {
  return game.externalId !== null ? `newgame:${game.sourceType}|${game.externalId}` : `newgame:${game.date}|${game.time ?? ""}|${sides}`;
}
const NEW_GAME_SIDES_KEY = /^(newgame:[^|]*\|[^|]*\|)([eo]\d+)-([eo]\d+)$/;
const refKeyPart = (side: SideRef) => sideKeyPart(side, "");

/**
 * A «new game» key by date, time and two known sides with `from` replaced by `to`: a merge or "Tā ir mūsu komanda"
 * gives the side another record, and a stored answer keyed by the old one would be lost. null: no such side.
 */
export function renameNewGameSide(key: string, from: SideRef, to: SideRef): string | null {
  const match = key.match(NEW_GAME_SIDES_KEY);
  if (!match) return null;
  const [, head, home, away] = match;
  const old = refKeyPart(from);
  if (home !== old && away !== old) return null;
  const rename = (part: string) => (part === old ? refKeyPart(to) : part);
  return `${head}${rename(home)}-${rename(away)}`;
}

export function sameGameKey(game: { sourceType: SourceType; externalId: string | null; date: string; time: string | null }, sides: string): string {
  return `same:${game.sourceType}|${game.externalId ?? `${game.date}|${game.time ?? ""}|${sides}`}`;
}
/** A game number the sync must not create a game for (sync_ignored_games): unique within its source type. */
export const ignoredNumberKey = (sourceType: string, externalId: string) => `${sourceType}|${externalId}`;
export const opponentKey = (sportKey: string, type: SourceType, name: string) => `opponent:${sportKey}|${type}|${name}`;
export const venueKey = (type: SourceType, name: string) => `venue:${type}|${name}`;
export const ourTeamKey = (entryId: number) => `ourteam:${entryId}|viola`;
export const entryRosterKey = (rowId: number, field: "number" | "position") => `entryroster:${rowId}|${field}`;

/** "Who is it?" of an entry roster row: by the person's number in the source, else name + birthdate, else name + row. */
export function whoEntryKey(entryId: number, row: { personId: string | null; name: string; birthDate: string | null; sequence: number }): string {
  if (row.personId !== null) return `who:entry:${entryId}|${row.personId}`;
  if (row.birthDate !== null) return `who:entry:${entryId}|${nameKey(row.name)}+${row.birthDate}`;
  return `who:entry:${entryId}|${nameKey(row.name)}+${row.sequence}`;
}

export function whoGameKey(gameId: number, occurrence: Occurrence): string {
  return `who:game:${gameId}|${occurrence.rowKind}|${occurrence.role}|${occurrence.side ?? "none"}|${occurrence.hash}|${occurrence.n}`;
}
/**
 * Whom the stored answer of a "who is it?" / "which side?" question names (`after.answer.personId`): a staff member
 * for a staff row of a protocol, else a player; null for every other kind.
 */
export function answerPersonTableOf(proposal: { kind: ProposalKind; subjectKey: string }): "players" | "staff" | null {
  if (proposal.kind !== "unknown_person" && proposal.kind !== "side_unknown") return null;
  return /^who:game:\d+\|staff\|/.test(proposal.subjectKey) ? "staff" : "players";
}
export function sideGameKey(gameId: number, occurrence: Occurrence): string {
  return `side:game:${gameId}|${occurrence.hash}|${occurrence.n}`;
}

/** The key of a question about a game that had no id when it was planned. */
export function renderNewGameKey(key: NewGameKey, gameId: number): string {
  if (key.kind === "field") return gameFieldKey(gameId, key.field);
  return key.kind === "who" ? whoGameKey(gameId, key.occurrence) : sideGameKey(gameId, key.occurrence);
}

/** A draft about a game created by the same write: the game id and the key filled in. */
export function bindNewGame(draft: ProposalDraft, gameId: number): ProposalDraft {
  if (!draft.newGameKey) return draft;
  const { newGameKey: key, ...rest } = draft;
  return { ...rest, gameId, subjectKey: renderNewGameKey(key, gameId) };
}

/** The hash of a protocol row's source content: kind, side, name, minute, added minutes, second; a lineup also its number. */
export function rowContentHash(content: {
  kind: string; side: Side | null; name: string | null; minute?: number | null; addedMinutes?: number | null;
  second?: number | null; number?: number | null;
}): string {
  const base = [content.kind, content.side, nameKey(content.name ?? ""), content.minute ?? null, content.addedMinutes ?? null, content.second ?? null];
  return versionOf(content.kind === "lineup" ? [...base, content.number ?? null] : base);
}

/**
 * Occurrence numbers: `n` counts, in source order (`sequence`), the rows with the same kind, role, side and hash in one
 * protocol version. Two goals without a minute written the same way get 0 and 1.
 */
export function assignOccurrences<Row extends { sequence: number; occurrence: Omit<Occurrence, "n"> }>(rows: readonly Row[]): (Row & { n: number })[] {
  const counters = new Map<string, number>();
  const ordered = [...rows].sort((a, b) => a.sequence - b.sequence);
  const numbered = new Map<Row, number>();
  for (const row of ordered) {
    const { rowKind, role, side, hash } = row.occurrence;
    const prefix = `${rowKind}|${role}|${side ?? "none"}|${hash}`;
    const n = counters.get(prefix) ?? 0;
    counters.set(prefix, n + 1);
    numbered.set(row, n);
  }
  return rows.map((row) => ({ ...row, n: numbered.get(row)! }));
}

const LIST_KEY = /^(newgame:|same:|opponent:|venue:|ourteam:|game:\d+\|)/;
const PROTOCOL_KEY = /^(?:who|side):game:(\d+)\|/;
const ROSTER_KEY = /^(?:who:entry:|entryroster:)/;

/**
 * Which read must be whole before an unconfirmed open proposal may be closed as outdated: the games list, the protocol
 * of one game, or the roster of one entry. null — never closed by the sweep. `entryroster:` keys need the entry id from
 * the row, so the caller passes it.
 */
export function sweepScopeOf(subjectKey: string, kind: ProposalKind, entryIdOfRosterRow?: number): SweepScope | null {
  const protocol = subjectKey.match(PROTOCOL_KEY);
  if (protocol) return { kind: "protocol", gameId: Number(protocol[1]) };
  const protocolField = subjectKey.match(/^game:(\d+)\|protocol$/);
  if (protocolField) return { kind: "protocol", gameId: Number(protocolField[1]) };
  if (ROSTER_KEY.test(subjectKey)) {
    const entryId = subjectKey.startsWith("who:entry:") ? Number(subjectKey.slice("who:entry:".length).split("|")[0]) : entryIdOfRosterRow;
    return entryId === undefined ? null : { kind: "roster", entryId };
  }
  if (kind === "reread") return null;
  return LIST_KEY.test(subjectKey) ? { kind: "list" } : null;
}
