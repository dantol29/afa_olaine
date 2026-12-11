// The protocol of a game as the sync would store it: rows of the four protocol tables with our people matched, rows
// that cannot be stored without a person or a side ("deferred", kept in the question), and the "who is it?" questions.
// Also the comparison with the stored protocol and the completeness check that guards a replacement inside the window.
// Pure.
import { canonicalJson, assignOccurrences, rowContentHash, sideGameKey, whoGameKey } from "@/lib/sync/keys";
import {
  matchSourcePlayer, matchSourceStaff, pendingNamesakes, type CandidateRosterRow, type PlayerMatchContext,
} from "@/lib/sync/match/people";
import { hasGameStarted } from "@/lib/rules/time";
import type {
  KnownGame, ObservedPerson, ObservedProtocol, Occurrence, ProtocolEventRow, ProtocolLineupRow, ProtocolRows,
  ProtocolStaffRow, RunContext, Side, SideMatch, SourceType, StoredProposal, SyncSnapshot,
} from "@/lib/sync/types";

/** Protocols of games that started at most this many days ago are read again every run. */
export const PROTOCOL_REREAD_DAYS = 14;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * Whether a game's protocol page is read in this run: a new game, a game without a protocol, a game that started in the
 * last PROTOCOL_REREAD_DAYS days, or one whose score in the list differs from the stored one. Reading every protocol in
 * every run would be hundreds of pages a day.
 */
export function needsProtocolRead(
  observed: { score: { home: number; away: number } | null },
  known: Pick<KnownGame, "row" | "protocol"> | null,
  now: number,
): boolean {
  if (known === null) return true;
  const { protocol, row } = known;
  if (protocol.events.length + protocol.lineups.length + protocol.staff.length + protocol.referees.length === 0) return true;
  if (hasGameStarted(row, now) && !hasGameStarted(row, now - PROTOCOL_REREAD_DAYS * MS_PER_DAY)) return true;
  if (!hasGameStarted(row, now)) return false;
  const stored = row.homeScore === null ? null : { home: row.homeScore, away: row.awayScore };
  return canonicalJson(observed.score) !== canonicalJson(stored);
}

/**
 * A "read again" the runs could not carry out in this many days (the source lists the game but keeps failing on its
 * protocol page) is closed as outdated with a note, so a run does not fetch the page for good. It is closed when a run
 * sees the game; a game the source no longer lists is not fetched at all, and its card waits for the admin.
 */
export const REREAD_EXPIRY_DAYS = 14;
export const REREAD_EXPIRED_MESSAGE = `Spēli neizdevās nolasīt vēlreiz ${REREAD_EXPIRY_DAYS} dienās: protokols paliek, kā ir`;

type RereadProposal = Pick<StoredProposal, "gameId" | "kind" | "status" | "after">;

/** When the "read again" was asked for (`after.requestedAt`, written by "Tā ir mūsu komanda"); null — not known. */
function rereadRequestedAt(proposal: RereadProposal): number | null {
  const at = (proposal.after as { requestedAt?: unknown } | null)?.requestedAt;
  return typeof at === "number" ? at : null;
}

/** An open "read again" older than REREAD_EXPIRY_DAYS. */
export function isRereadExpired(proposal: RereadProposal, now: number): boolean {
  const at = rereadRequestedAt(proposal);
  return proposal.kind === "reread" && proposal.status === "open" && at !== null && now - at > REREAD_EXPIRY_DAYS * MS_PER_DAY;
}

/**
 * An open, not expired "read again" of the game: "Tā ir mūsu komanda" moved one of its sides from an opponent to our
 * entry, so its protocol is read in the next run whatever its age (the rule above would skip a game older than 14 days).
 */
export function hasOpenReread(gameId: number, proposals: readonly RereadProposal[], now: number): boolean {
  return proposals.some((proposal) => proposal.gameId === gameId && proposal.kind === "reread" && proposal.status === "open" && !isRereadExpired(proposal, now));
}

/** Source content of a row whose person (or side) the admin has to name; written into the question. */
export type RowContent = {
  rowKind: "event" | "lineup" | "staff"; role: "main" | "second"; side: Side | null; name: string | null;
  kind?: string; minute?: number | null; addedMinutes?: number | null; second?: number | null; number?: number | null;
  personId?: string | null;
};
/** A row kept in the question until it is answered: it cannot be stored without its person or side. */
export type DeferredRow =
  | { rowKind: "event"; row: Omit<ProtocolEventRow, "side"> & { side: Side | null } }
  | { rowKind: "lineup"; row: Omit<ProtocolLineupRow, "playerId"> & { name: string; personId: string | null } }
  | { rowKind: "staff"; row: Omit<ProtocolStaffRow, "staffId"> & { name: string; personId: string | null } };

export type ProtocolQuestion = {
  kind: "unknown_person" | "side_unknown";
  occurrence: Occurrence;
  content: RowContent;
  deferred: DeferredRow | null;
  candidates: { id: number; name: string; birthdate?: string | null }[];
  /** Roster rows read in this run, still unanswered, with the same name: a new namesake may be this person too. */
  pending: { sourceId: number; sequence: number; name: string; birthDate: string | null }[];
};

export type BuiltProtocol = { rows: ProtocolRows; deferred: DeferredRow[]; questions: ProtocolQuestion[] };

export type ProtocolPeopleContext = {
  sourceType: SourceType;
  snapshot: Pick<SyncSnapshot, "players" | "staff" | "entryRosters">;
  context: Pick<RunContext, "rosterRows" | "rosterListed">;
  /** Applied answers of this game by occurrence (keys with the game id left out). */
  answers: GameAnswers;
};

/** "Who is it?" answers: occurrence → person; "which side?" answers: occurrence → side and the person, if named. */
export type GameAnswers = { who: ReadonlyMap<string, number>; side: ReadonlyMap<string, { side: Side; personId: number | null }> };
export const NO_ANSWERS: GameAnswers = { who: new Map(), side: new Map() };

/** The roster rows a player of our entry may be: entry_rosters ∪ this run's read rows (unanswered ones too). */
export function candidatesRosterOf(entryId: number, ctx: Pick<ProtocolPeopleContext, "snapshot" | "context">): CandidateRosterRow[] {
  const stored: CandidateRosterRow[] = (ctx.snapshot.entryRosters.get(entryId) ?? []).map((row) => ({ kind: "player", playerId: row.playerId }));
  const read: CandidateRosterRow[] = (ctx.context.rosterRows.get(entryId) ?? []).map((run) => (run.playerId !== null
    ? { kind: "player", playerId: run.playerId }
    : { kind: "pending", sourceId: run.sourceId, sequence: run.row.sequence, name: run.row.name, birthDate: run.row.birthDate }));
  return [...stored, ...read];
}

const WHO_PREFIX = /^who:game:\d+\|/;
const SIDE_PREFIX = /^side:game:\d+\|/;

/** The occurrence part of a question key without the game: the same for every version that has the row. */
export function occurrenceKey(occurrence: Occurrence, kind: "who" | "side" = "who"): string {
  return kind === "who" ? whoGameKey(0, occurrence).replace(WHO_PREFIX, "") : sideGameKey(0, occurrence).replace(SIDE_PREFIX, "");
}

type Slot = {
  sequence: number;
  occurrence: Omit<Occurrence, "n">;
  content: RowContent;
};

/** The hash a row of this content gets in its question's key. */
export function questionHash(content: RowContent): string {
  return rowContentHash({
    kind: content.rowKind === "event" ? content.kind ?? "event" : content.rowKind, side: content.side, name: content.name,
    minute: content.minute, addedMinutes: content.addedMinutes, second: content.second, number: content.number,
  });
}

function slotOf(sequence: number, content: RowContent): Slot {
  const hash = questionHash(content);
  return { sequence, occurrence: { rowKind: content.rowKind, role: content.role, side: content.side, hash }, content };
}

const ourEntry = (sides: [SideMatch, SideMatch], side: Side): number | null => {
  const match = sides[side === "home" ? 0 : 1];
  return match.kind === "entry" ? match.entryId : null;
};

/**
 * Builds the protocol to store. Our sides' people are matched (reliable sign, else the applied answer of the same
 * occurrence, else a question); opponents stay text; lineups and staff are kept for our sides only; referees for all.
 */
export function buildProtocol(observed: ObservedProtocol, sides: [SideMatch, SideMatch], ctx: ProtocolPeopleContext): BuiltProtocol {
  const events = observed.events ?? [];
  const lineups = observed.lineups ?? [];
  // Every row that names a person (or lacks a side) gets an occurrence in this version, numbered in source order.
  const slots: Slot[] = [];
  const eventSlots = new Map<number, { main?: Slot; second?: Slot; side?: Slot }>();
  for (const event of events) {
    const base = { kind: event.kind, minute: event.minute, addedMinutes: event.addedMinutes, second: event.second };
    const entry: { main?: Slot; second?: Slot; side?: Slot } = {};
    if (event.side === null) {
      entry.side = slotOf(event.sequence, { rowKind: "event", role: "main", side: null, name: event.player?.name ?? null, ...base });
    } else {
      if (event.player) entry.main = slotOf(event.sequence, { rowKind: "event", role: "main", side: event.side, name: event.player.name, personId: event.player.personId, ...base });
      if (event.secondPlayer) entry.second = slotOf(event.sequence, { rowKind: "event", role: "second", side: event.side, name: event.secondPlayer.name, personId: event.secondPlayer.personId, ...base });
    }
    for (const slot of [entry.main, entry.second, entry.side]) if (slot) slots.push(slot);
    eventSlots.set(event.sequence, entry);
  }
  const lineupSlots = new Map<number, Slot>();
  for (const row of lineups) {
    if (ourEntry(sides, row.side) === null) continue;
    const slot = slotOf(row.sequence, { rowKind: "lineup", role: "main", side: row.side, name: row.person.name, number: row.number, personId: row.person.personId });
    lineupSlots.set(row.sequence, slot);
    slots.push(slot);
  }
  const coachSlots = new Map<string, Slot>();
  for (const coach of observed.coaches) {
    if (ourEntry(sides, coach.side) === null) continue;
    const slot = slotOf(coach.sequence, { rowKind: "staff", role: "main", side: coach.side, name: coach.name });
    coachSlots.set(`${coach.side}|${coach.sequence}`, slot);
    slots.push(slot);
  }
  const numbered = new Map<Slot, Occurrence>();
  assignOccurrences(slots).forEach((slot, index) => numbered.set(slots[index], { ...slot.occurrence, n: slot.n }));

  const questions: ProtocolQuestion[] = [];
  const deferred: DeferredRow[] = [];
  const playerCtx = (side: Side, takenIds: ReadonlySet<number>): PlayerMatchContext => {
    const entryId = ourEntry(sides, side)!;
    return {
      sourceType: ctx.sourceType, players: ctx.snapshot.players, candidatesRoster: candidatesRosterOf(entryId, ctx),
      rosterListed: ctx.context.rosterListed.get(entryId) ?? new Set(), takenIds,
    };
  };
  const pendingOf = (side: Side, name: string) =>
    pendingNamesakes(name, candidatesRosterOf(ourEntry(sides, side)!, ctx)).map(({ sourceId, sequence, name: pendingName, birthDate }) => ({ sourceId, sequence, name: pendingName, birthDate }));
  const answerOf = (occurrence: Occurrence) => ctx.answers.who.get(occurrenceKey(occurrence)) ?? null;
  const toCandidates = (list: { id: number; name: string; birthdate?: string }[]) =>
    list.map((candidate) => ({ id: candidate.id, name: candidate.name, birthdate: candidate.birthdate ?? null }));

  // Events: our people are matched; an unknown one stays text in the event and gets a question.
  const eventRows: ProtocolEventRow[] = [];
  for (const event of events) {
    const entry = eventSlots.get(event.sequence)!;
    if (event.side === null) {
      const occurrence = numbered.get(entry.side!)!;
      const answered = ctx.answers.side.get(occurrenceKey(occurrence, "side"));
      if (answered) {
        // The admin named the side (and maybe the person): the row is stored like any other, as the answer wrote it.
        const ours = ourEntry(sides, answered.side) !== null;
        eventRows.push({
          kind: event.kind, side: answered.side,
          playerId: ours ? answered.personId : null, playerName: ours && answered.personId !== null ? null : event.player?.name ?? null,
          secondPlayerId: null, secondPlayerName: event.secondPlayer?.name ?? null,
          minute: event.minute, addedMinutes: event.addedMinutes, second: event.second, sequence: event.sequence,
        });
        continue;
      }
      const row: DeferredRow = { rowKind: "event", row: {
        kind: event.kind, side: null, playerId: null, playerName: event.player?.name ?? null, secondPlayerId: null,
        secondPlayerName: event.secondPlayer?.name ?? null, minute: event.minute, addedMinutes: event.addedMinutes,
        second: event.second, sequence: event.sequence,
      } };
      deferred.push(row);
      questions.push({ kind: "side_unknown", occurrence, content: entry.side!.content, deferred: row, candidates: [], pending: [] });
      continue;
    }
    const ours = ourEntry(sides, event.side) !== null;
    const person = (observedPerson: ObservedPerson | null, slot: Slot | undefined): { id: number | null; name: string | null } => {
      if (!observedPerson || !slot) return { id: null, name: null };
      if (!ours) return { id: null, name: observedPerson.name };
      const occurrence = numbered.get(slot)!;
      const match = matchSourcePlayer({ name: observedPerson.name, personId: observedPerson.personId, birthDate: null }, playerCtx(event.side!, new Set()));
      const id = match.playerId ?? answerOf(occurrence);
      if (id !== null) return { id, name: null };
      questions.push({ kind: "unknown_person", occurrence, content: slot.content, deferred: null, candidates: toCandidates(match.candidates), pending: pendingOf(event.side!, observedPerson.name) });
      return { id: null, name: observedPerson.name };
    };
    const main = person(event.player, entry.main);
    const second = person(event.secondPlayer, entry.second);
    eventRows.push({
      kind: event.kind, side: event.side, playerId: main.id, playerName: main.name, secondPlayerId: second.id,
      secondPlayerName: second.name, minute: event.minute, addedMinutes: event.addedMinutes, second: event.second, sequence: event.sequence,
    });
  }

  // Lineups of our sides: reliable signs first for every row, so one person given to two rows makes both questions
  // whatever their order; then the roster sign for the rest; then applied answers.
  const lineupRows: ProtocolLineupRow[] = [];
  for (const side of ["home", "away"] as const) {
    if (ourEntry(sides, side) === null) continue;
    const rows = lineups.filter((row) => row.side === side).sort((a, b) => a.sequence - b.sequence);
    const picked = new Map<number, number | null>();
    const firstPass = rows.map((row) => matchSourcePlayer({ name: row.person.name, personId: row.person.personId, birthDate: null }, playerCtx(side, new Set())));
    const reliable = firstPass.map((match) => (match.sign === "number" || match.sign === "nameDate" ? match.playerId : null));
    const reliableIds = reliable.filter((id): id is number => id !== null);
    const once = (ids: number[], id: number) => ids.filter((other) => other === id).length === 1;
    const taken = new Set(reliableIds);
    const secondPass = rows.map((row, index) => {
      if (reliable[index] !== null) return null;
      return matchSourcePlayer({ name: row.person.name, personId: row.person.personId, birthDate: null }, playerCtx(side, taken)).playerId;
    });
    const secondIds = secondPass.filter((id): id is number => id !== null);
    rows.forEach((row, index) => {
      const first = reliable[index];
      const byRoster = secondPass[index];
      let id: number | null = null;
      if (first !== null && once(reliableIds, first)) id = first;
      else if (first === null && byRoster !== null && once(secondIds, byRoster)) id = byRoster;
      const occurrence = numbered.get(lineupSlots.get(row.sequence)!)!;
      id ??= answerOf(occurrence);
      if (id !== null && [...picked.values()].includes(id)) id = null;
      picked.set(row.sequence, id);
      if (id !== null) {
        lineupRows.push({ side, playerId: id, number: row.number, isStarter: row.isStarter, isCaptain: row.isCaptain, isGoalkeeper: row.isGoalkeeper });
        return;
      }
      const deferredRow: DeferredRow = { rowKind: "lineup", row: {
        side, number: row.number, isStarter: row.isStarter, isCaptain: row.isCaptain, isGoalkeeper: row.isGoalkeeper,
        name: row.person.name, personId: row.person.personId,
      } };
      deferred.push(deferredRow);
      questions.push({
        kind: "unknown_person", occurrence, content: lineupSlots.get(row.sequence)!.content, deferred: deferredRow,
        candidates: toCandidates(firstPass[index].candidates), pending: pendingOf(side, row.person.name),
      });
    });
  }

  // Staff of our sides: the number or one name among all staff, else the applied answer, else a question.
  const staffRows: ProtocolStaffRow[] = [];
  for (const coach of observed.coaches) {
    if (ourEntry(sides, coach.side) === null) continue;
    const slot = coachSlots.get(`${coach.side}|${coach.sequence}`)!;
    const occurrence = numbered.get(slot)!;
    const match = matchSourceStaff(coach.name, ctx.snapshot.staff, ctx.sourceType, null);
    const taken = (staffId: number) => staffRows.some((row) => row.staffId === staffId && row.side === coach.side);
    const answered = answerOf(occurrence);
    // A second row naming a staff member already on this side is asked about, not dropped; an answer naming that same
    // person again says the row is a repeat, and it is left out.
    const id = match.staffId !== null && !taken(match.staffId) ? match.staffId : answered;
    if (id !== null) {
      if (!taken(id)) staffRows.push({ side: coach.side, staffId: id, roleText: coach.roleText });
      continue;
    }
    const deferredRow: DeferredRow = { rowKind: "staff", row: { side: coach.side, roleText: coach.roleText, name: coach.name, personId: null } };
    deferred.push(deferredRow);
    questions.push({ kind: "unknown_person", occurrence, content: slot.content, deferred: deferredRow, candidates: match.candidates, pending: [] });
  }

  const referees = [...observed.referees].sort((a, b) => a.sequence - b.sequence).map((referee) => ({ name: referee.name, roleText: referee.roleText }));
  return { rows: { events: eventRows, lineups: lineupRows, staff: staffRows, referees }, deferred, questions };
}

/**
 * The comparable form of protocol rows: events in their order without the sequence numbers themselves (a shifted
 * separator on the page is no change), lineups and staff in a fixed order, referees in their order.
 */
export function canonicalProtocol(rows: ProtocolRows): string {
  const events = [...rows.events]
    .map((row, index) => ({ row, index }))
    .sort((a, b) => (a.row.sequence ?? Number.MAX_SAFE_INTEGER) - (b.row.sequence ?? Number.MAX_SAFE_INTEGER) || a.index - b.index)
    .map(({ row }) => {
      const { sequence: _sequence, ...rest } = row;
      void _sequence;
      return rest;
    });
  const byText = <T>(list: T[]) => [...list].sort((a, b) => canonicalJson(a).localeCompare(canonicalJson(b)));
  return canonicalJson({ events, lineups: byText(rows.lineups), staff: byText(rows.staff), referees: rows.referees });
}

export const isEmptyProtocol = (rows: ProtocolRows) =>
  rows.events.length + rows.lineups.length + rows.staff.length + rows.referees.length === 0;

const GOAL_KINDS = new Set(["goal", "penalty_goal", "penalty_goal_10m", "own_goal"]);
const CARD_KINDS = new Set(["yellow", "second_yellow", "red"]);

export type ProtocolCounts = { goals: number; cards: number; substitutions: number; lineups: number; staff: number; referees: number };

/** Rows of each kind, the deferred ones (kept in questions) included. */
export function protocolCounts(rows: ProtocolRows, deferred: readonly DeferredRow[]): ProtocolCounts {
  const eventKinds = [...rows.events.map((row) => row.kind), ...deferred.flatMap((row) => (row.rowKind === "event" ? [row.row.kind] : []))];
  return {
    goals: eventKinds.filter((kind) => GOAL_KINDS.has(kind)).length,
    cards: eventKinds.filter((kind) => CARD_KINDS.has(kind)).length,
    substitutions: eventKinds.filter((kind) => kind === "substitution").length,
    lineups: rows.lineups.length + deferred.filter((row) => row.rowKind === "lineup").length,
    staff: rows.staff.length + deferred.filter((row) => row.rowKind === "staff").length,
    referees: rows.referees.length,
  };
}

/** Deferred rows of the stored version: kept in the game's open "who is it?" / "which side?" questions. */
export function storedDeferred(gameId: number, proposals: readonly StoredProposal[]): DeferredRow[] {
  return proposals.flatMap((proposal) => {
    if (proposal.gameId !== gameId || proposal.status !== "open") return [];
    if (proposal.kind !== "unknown_person" && proposal.kind !== "side_unknown") return [];
    const row = (proposal.after as { deferred?: DeferredRow | null } | null)?.deferred;
    return row ? [row] : [];
  });
}

/**
 * Complete enough to replace the stored protocol by itself inside the window: the goals of the feed per side equal the
 * score (not checked for a technical result, a game without a score, or a protocol without a feed), and no kind of rows
 * got fewer (goals, cards, substitutions, lineup rows, staff, referees). A different author of the same goal is no loss.
 */
export function isProtocolComplete(input: {
  rows: ProtocolRows; deferred: readonly DeferredRow[]; feedMissing: boolean;
  stored: ProtocolRows; storedDeferred: readonly DeferredRow[];
  score: { home: number; away: number } | null; technical: boolean;
}): boolean {
  if (!input.technical && input.score !== null && !input.feedMissing) {
    const goals = { home: 0, away: 0 };
    for (const row of input.rows.events) if (GOAL_KINDS.has(row.kind)) goals[row.side] += 1;
    if (goals.home !== input.score.home || goals.away !== input.score.away) return false;
  }
  const now = protocolCounts(input.rows, input.deferred);
  const before = protocolCounts(input.stored, input.storedDeferred);
  return (Object.keys(now) as (keyof ProtocolCounts)[]).every((kind) => now[kind] >= before[kind]);
}

/** The keys a built protocol's questions get once the game id is known. */
export function questionKey(gameId: number, question: ProtocolQuestion): string {
  return question.kind === "side_unknown" ? sideGameKey(gameId, question.occurrence) : whoGameKey(gameId, question.occurrence);
}

/** Applied answers of one game by occurrence (the key without the game id). */
export function answersOf(gameId: number | null, proposals: readonly StoredProposal[]): GameAnswers {
  const who = new Map<string, number>();
  const side = new Map<string, { side: Side; personId: number | null }>();
  if (gameId === null) return { who, side };
  const whoPrefix = `who:game:${gameId}|`;
  const sidePrefix = `side:game:${gameId}|`;
  for (const proposal of proposals) {
    if (proposal.status !== "applied") continue;
    if (proposal.subjectKey.startsWith(whoPrefix) && proposal.answerPersonId !== null) {
      who.set(proposal.subjectKey.slice(whoPrefix.length), proposal.answerPersonId);
    } else if (proposal.subjectKey.startsWith(sidePrefix) && proposal.answerSide) {
      side.set(proposal.subjectKey.slice(sidePrefix.length), { side: proposal.answerSide, personId: proposal.answerPersonId });
    }
  }
  return { who, side };
}
