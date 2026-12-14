// Which records a stored proposal names: in its key (`game:12|…`, `who:entry:3|…`, the sides `e3-o45` of a new
// game's key) and inside its JSON (the sides and venue of an observation, the people of a protocol, the person an
// answer named). A merge uses it to find the proposals that still name the record merged away. Each kind is read
// by its own known shape, not by searching the text, and the table of readers is keyed by every kind, so a new kind
// does not compile until it says what it holds. Pure.
import { answerPersonTableOf } from "@/lib/sync/keys";
import type { ProposalKind } from "@/lib/sync/types";

export { answerPersonTableOf };

export type ProposalReferences = {
  entries: Set<number>; opponents: Set<number>; venues: Set<number>; players: Set<number>; staff: Set<number>;
  games: Set<number>; entryRosters: Set<number>;
};
export type ReferencedTable = keyof ProposalReferences;
/** One record a merge looks for. */
export type RecordRef = { table: ReferencedTable; id: number };

export type ProposalContent = { kind: ProposalKind; subjectKey: string; before: unknown; after: unknown };

const emptyReferences = (): ProposalReferences => ({
  entries: new Set(), opponents: new Set(), venues: new Set(), players: new Set(), staff: new Set(), games: new Set(),
  entryRosters: new Set(),
});

type Json = Record<string, unknown>;
const asObject = (value: unknown): Json | null => (value !== null && typeof value === "object" && !Array.isArray(value) ? value as Json : null);
const asList = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const add = (set: Set<number>, value: unknown) => {
  if (typeof value === "number" && Number.isInteger(value)) set.add(value);
};

// ---------------------------------------------------------------------------
// Keys (sync/keys.ts builds them)
// ---------------------------------------------------------------------------

const GAME_KEY = /^(?:game:|who:game:|side:game:)(\d+)\|/;
const ENTRY_KEY = /^(?:who:entry:|ourteam:)(\d+)\|/;
const ENTRY_ROSTER_KEY = /^entryroster:(\d+)\|/;
const FIELD_KEY = /^game:\d+\|(\w+)$/;
const SIDE_TOKEN = /(?:^|-)([eo])(\d+)(?=-|$)/g;

/** The sides part of a new game's key without a source number: `newgame:<date>|<time>|<sides>`, `same:<type>|<date>|<time>|<sides>`. */
function sidesPartOf(subjectKey: string): string | null {
  const parts = subjectKey.split("|");
  if (subjectKey.startsWith("newgame:") && parts.length === 3) return parts[2];
  if (subjectKey.startsWith("same:") && parts.length === 4) return parts[3];
  return null;
}

function readKey(subjectKey: string, refs: ProposalReferences) {
  add(refs.games, Number(subjectKey.match(GAME_KEY)?.[1]));
  add(refs.entries, Number(subjectKey.match(ENTRY_KEY)?.[1]));
  add(refs.entryRosters, Number(subjectKey.match(ENTRY_ROSTER_KEY)?.[1]));
  const sides = sidesPartOf(subjectKey);
  if (sides === null) return;
  // A name the source wrote ("?name-key") may hold dashes but never digits (`nameKey` keeps letters only), so a token
  // "e12" / "o45" between dashes is always a side.
  for (const [, kind, id] of sides.matchAll(SIDE_TOKEN)) add(kind === "e" ? refs.entries : refs.opponents, Number(id));
}

/** Whom an answer or a candidate of this question names: a staff member for a staff row of a protocol, else a player. */
function personTableOf(proposal: ProposalContent): "players" | "staff" {
  return answerPersonTableOf(proposal) ?? "players";
}

// ---------------------------------------------------------------------------
// Shapes inside the JSON
// ---------------------------------------------------------------------------

function readSide(value: unknown, refs: ProposalReferences) {
  const side = asObject(value);
  if (!side) return;
  if (side.kind === "entry") add(refs.entries, side.entryId);
  else if (side.kind === "opponent") add(refs.opponents, side.opponentId);
  else if (side.kind === "conflict") {
    readSide(side.byName, refs);
    readSide(side.byNumber, refs);
  }
}

/** `after.observations` of a question about a new game (solve/game.ts `summary`). */
function readObservations(after: unknown, refs: ProposalReferences) {
  for (const observation of asList(asObject(after)?.observations)) {
    const summary = asObject(observation);
    asList(summary?.sides).forEach((side) => readSide(side, refs));
    add(refs.venues, summary?.venueId);
  }
}

/** Stored or built protocol rows (`ProtocolRows`). */
function readProtocolRows(value: unknown, refs: ProposalReferences) {
  const rows = asObject(value);
  for (const event of asList(rows?.events)) {
    add(refs.players, asObject(event)?.playerId);
    add(refs.players, asObject(event)?.secondPlayerId);
  }
  for (const lineup of asList(rows?.lineups)) add(refs.players, asObject(lineup)?.playerId);
  for (const member of asList(rows?.staff)) add(refs.staff, asObject(member)?.staffId);
}

/** Rows kept in questions until answered (`DeferredRow`): an event may already name its people, the others never do. */
function readDeferred(value: unknown, refs: ProposalReferences) {
  for (const deferred of Array.isArray(value) ? value : [value]) {
    const item = asObject(deferred);
    if (item?.rowKind !== "event") continue;
    add(refs.players, asObject(item.row)?.playerId);
    add(refs.players, asObject(item.row)?.secondPlayerId);
  }
}

function readCandidates(value: unknown, table: "players" | "staff", refs: ProposalReferences) {
  for (const candidate of asList(value)) add(refs[table], asObject(candidate)?.id);
}

/** A protocol question as `sources_disagree` about a protocol carries it (`ProtocolQuestion`). */
function readQuestions(value: unknown, refs: ProposalReferences) {
  for (const question of asList(value)) {
    const item = asObject(question);
    const rowKind = asObject(item?.occurrence)?.rowKind;
    readCandidates(item?.candidates, rowKind === "staff" ? "staff" : "players", refs);
    readDeferred(item?.deferred, refs);
  }
}

/** One connection's protocol as a value: `{ rows, deferred, questions }`. */
function readProtocolValue(value: unknown, refs: ProposalReferences) {
  const item = asObject(value);
  readProtocolRows(item?.rows, refs);
  readDeferred(asList(item?.deferred), refs);
  readQuestions(item?.questions, refs);
}

/** A game field's value: only a venue is a record. */
function readFieldValue(field: string | undefined, value: unknown, refs: ProposalReferences) {
  if (field === "venueId") add(refs.venues, value);
  else if (field === "protocol") readProtocolValue(value, refs);
}

/** manual_differs, late_change, sources_disagree: "was" is the stored value, "became" one value or `{ value, values }`. */
function readField(proposal: ProposalContent, refs: ProposalReferences) {
  const field = proposal.subjectKey.match(FIELD_KEY)?.[1];
  if (field === "protocol") readProtocolRows(asObject(proposal.before)?.rows, refs);
  else readFieldValue(field, proposal.before, refs);
  if (proposal.kind !== "sources_disagree") return readFieldValue(field, proposal.after, refs);
  const after = asObject(proposal.after);
  readFieldValue(field, after?.value, refs);
  for (const entry of asList(after?.values)) readFieldValue(field, asObject(entry)?.value, refs);
}

/** "Who is it?" / "which side?": the candidates, the deferred row and the applied answer. */
function readPersonQuestion(proposal: ProposalContent, refs: ProposalReferences) {
  const after = asObject(proposal.after);
  const table = personTableOf(proposal);
  readCandidates(after?.candidates, table, refs);
  readDeferred(after?.deferred, refs);
  add(refs[table], asObject(after?.answer)?.personId);
}

const nothingMore = () => {};

const READERS: Readonly<Record<ProposalKind, (proposal: ProposalContent, refs: ProposalReferences) => void>> = {
  manual_differs: readField,
  late_change: readField,
  sources_disagree: readField,
  protocol_changed: (proposal, refs) => {
    readProtocolRows(asObject(proposal.before)?.rows, refs);
    readProtocolRows(asObject(proposal.after)?.rows, refs);
    readDeferred(asList(asObject(proposal.after)?.deferred), refs);
  },
  game_missing: (proposal, refs) => {
    const row = asObject(proposal.before);
    add(refs.entries, row?.homeEntryId);
    add(refs.entries, row?.awayEntryId);
    add(refs.opponents, row?.homeOpponentId);
    add(refs.opponents, row?.awayOpponentId);
    add(refs.venues, row?.venueId);
  },
  // Named by what the source wrote; the key holds the name, not a number.
  unknown_opponent: nothingMore,
  looks_like_us: nothingMore,
  unknown_venue: nothingMore,
  logo_manual: nothingMore,
  our_team_unknown: nothingMore,
  id_conflict: (proposal, refs) => {
    readSide(asObject(proposal.before)?.byName, refs);
    readSide(asObject(proposal.before)?.byNumber, refs);
  },
  unknown_person: readPersonQuestion,
  side_unknown: readPersonQuestion,
  roster_missing: (proposal, refs) => {
    add(refs.entryRosters, asObject(proposal.before)?.rowId);
    add(refs.players, asObject(proposal.before)?.playerId);
  },
  same_game: (proposal, refs) => {
    for (const candidate of asList(asObject(proposal.before)?.candidates)) {
      add(refs.games, asObject(candidate)?.gameId);
      add(refs.venues, asObject(candidate)?.venueId);
    }
    readObservations(proposal.after, refs);
  },
  same_time: (proposal, refs) => readObservations(proposal.after, refs),
  no_time: (proposal, refs) => readObservations(proposal.after, refs),
  no_venue: (proposal, refs) => readObservations(proposal.after, refs),
  new_game_variant: (proposal, refs) => readObservations(proposal.after, refs),
  reread: nothingMore,
};

/** The kinds the readers know: every kind of the sync (checked by a test as well as by the type). */
export const READ_PROPOSAL_KINDS = Object.keys(READERS) as ProposalKind[];

export function proposalReferences(proposal: ProposalContent): ProposalReferences {
  const refs = emptyReferences();
  readKey(proposal.subjectKey, refs);
  READERS[proposal.kind]?.(proposal, refs);
  return refs;
}

export function refersTo(proposal: ProposalContent, ref: RecordRef): boolean {
  return proposalReferences(proposal)[ref.table].has(ref.id);
}
