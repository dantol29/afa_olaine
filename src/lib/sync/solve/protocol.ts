// The protocol of a game as the sync would store it: rows of the four protocol tables with our people matched, rows
// that cannot be stored without a person or a side ("deferred", kept in the question), and the "who is it?" questions.
// Also the comparison with the stored protocol and the completeness check that guards a replacement inside the window.
// Pure.
import { canonicalJson, assignOccurrences, rowContentHash, sideGameKey, whoGameKey } from "@/lib/sync/keys";
import {
  matchSourcePlayer, matchSourceStaff, pendingNamesakes, type CandidateRosterRow, type PlayerMatchContext,
} from "@/lib/sync/match/people";
import { nameKey } from "@/lib/player-import";
import { hasGameStarted } from "@/lib/rules/time";
import type {
  KnownGame, ObservedPerson, ObservedProtocol, Occurrence, ProtocolEventRow, ProtocolLineupRow, ProtocolRows,
  ProtocolStaffRow, RunContext, Side, SideMatch, SourceType, StoredProposal, SyncSnapshot,
} from "@/lib/sync/types";

/** Protocols of games that started at most this many days ago are read again every run. */
export const PROTOCOL_REREAD_DAYS = 14;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

export const hasStoredProtocol = (protocol: ProtocolRows) =>
  protocol.events.length + protocol.lineups.length + protocol.staff.length + protocol.referees.length > 0;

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
  if (!hasStoredProtocol(protocol)) return true;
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
 * A "read again" ordered only to ask what an older card could not (proposals/answer.ts): what is read is proposed, never
 * written over the stored protocol by itself. Any other one (our side changed) lifts the window.
 */
export function onlyAsks(proposal: Pick<StoredProposal, "after">): boolean {
  return (proposal.after as { confirm?: unknown } | null)?.confirm === true;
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

/**
 * One applied answer: `of` — how many rows of the same content the protocol had when it was asked, `named` — the rows
 * among them the source named itself then (occurrence.named).
 */
export type Answered<Value> = { of: number; value: Value; named?: Readonly<Record<string, number>> };
type AnswersByRow<Value> = ReadonlyMap<string, ReadonlyMap<number, Answered<Value>>>;
/**
 * Applied answers by row content (the occurrence key without its number), then by occurrence number. "Who is it?"
 * gives a person; "which side?" gives a side and the person, if named.
 */
export type GameAnswers = { who: AnswersByRow<number>; side: AnswersByRow<{ side: Side; personId: number | null }> };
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

/** The content part of a question key, without the game and the occurrence number: the same in every version. */
export function rowsKey(occurrence: Occurrence, kind: "who" | "side" = "who"): string {
  const key = kind === "who" ? whoGameKey(0, occurrence).replace(WHO_PREFIX, "") : sideGameKey(0, occurrence).replace(SIDE_PREFIX, "");
  return key.slice(0, key.lastIndexOf("|"));
}

/**
 * Whether the answer given for place `n` may still be read by its place while the source names some of the equal rows
 * (`named`). With another count of rows the place says nothing. Neither does an answer giving a person the source now
 * puts in another row, unless the admin gave it knowing that, or said himself that the other row is that person's too
 * (a player scoring twice).
 */
export function answerHolds<Value>(
  answers: ReadonlyMap<number, Answered<Value>>, n: number, of: number | undefined, named: Readonly<Record<string, number>>,
): boolean {
  const answer = answers.get(n);
  const others = Object.entries(named);
  if (answer === undefined || others.length === 0) return answer !== undefined;
  if (of !== undefined && answer.of !== of) return false;
  return !others.some(([place, person]) => Number(place) !== n && answer.value === person
    && answers.get(Number(place))?.value !== person && answer.named?.[place] !== person);
}

/**
 * The answer for one row of a protocol version. Rows of equal content are told apart only by their order, so once there
 * are fewer of them than when the admin answered, nothing says which of them left: an answer is carried over only if
 * every one of those rows got the same one; otherwise the rows are asked about again. So they are when the source now
 * names one of them (`named`) as somebody else than the answer for its place did: the order no longer holds. While any
 * of them is named, an answer is taken by its place only as `answerHolds` allows.
 */
export function carriedAnswer<Value>(
  answers: ReadonlyMap<number, Answered<Value>> | undefined, occurrence: Occurrence, named: Readonly<Record<string, number>> = {},
): Value | null {
  if (!answers) return null;
  const contradicted = Object.entries(named).some(([n, person]) => {
    const answer = answers.get(Number(n));
    return answer !== undefined && answer.value !== person;
  });
  if (contradicted) return null;
  if (Object.keys(named).length > 0) return answerHolds(answers, occurrence.n, occurrence.of, named) ? answers.get(occurrence.n)!.value : null;
  const all = [...answers.values()];
  const asked = Math.max(...all.map((answer) => answer.of));
  if ((occurrence.of ?? asked) >= asked) return answers.get(occurrence.n)?.value ?? null;
  const same = all.length === asked && all.every((answer) => canonicalJson(answer.value) === canonicalJson(all[0].value));
  return same ? all[0].value : null;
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

const opposite = (side: Side): Side => (side === "home" ? "away" : "home");

/** The side of an event's author: an own goal is stored on the side it counts for, its author plays for the other. */
export const authorSide = (kind: string, side: Side): Side => (kind === "own_goal" ? opposite(side) : side);

const CARD_KINDS: ReadonlySet<string> = new Set(["yellow", "second_yellow", "red"]);

/**
 * A card of the game's own official who did not take the field: not in the line-up, or left on the bench. Without the
 * side's line-up (and, for the bench, its substitutions) nobody can tell, so nothing is assumed. Who started is unknown (null) counts as having played.
 */
function isCoachCard(observed: ObservedProtocol, kind: string, side: Side, name: string): boolean {
  if (!CARD_KINDS.has(kind)) return false;
  const key = nameKey(name);
  const same = (other: string | undefined) => other !== undefined && nameKey(other) === key;
  if (!observed.coaches.some((coach) => coach.side === side && same(coach.name))) return false;
  const lineup = (observed.lineups ?? []).filter((row) => row.side === side);
  if (lineup.length === 0 || lineup.some((row) => row.isStarter !== false && same(row.person.name))) return false;
  // Listed on the bench: only recorded substitutions show that he stayed there.
  if (lineup.some((row) => same(row.person.name))
    && !(observed.events ?? []).some((event) => event.kind === "substitution" && event.side === side && event.player && event.secondPlayer)) return false;
  return !(observed.events ?? []).some((event) => !CARD_KINDS.has(event.kind) && event.side !== null
    && ((authorSide(event.kind, event.side) === side && same(event.player?.name)) || (event.side === side && same(event.secondPlayer?.name))));
}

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
  // Keyed by side too: one table row of the page holds a player of each side under the same sequence number.
  const lineupSlots = new Map<string, Slot>();
  for (const row of lineups) {
    if (ourEntry(sides, row.side) === null) continue;
    const slot = slotOf(row.sequence, { rowKind: "lineup", role: "main", side: row.side, name: row.person.name, number: row.number, personId: row.person.personId });
    lineupSlots.set(`${row.side}|${row.sequence}`, slot);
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
  const assigned = assignOccurrences(slots);
  const alike = (occurrence: Omit<Occurrence, "n">) => `${occurrence.rowKind}|${occurrence.role}|${occurrence.side}|${occurrence.hash}`;
  const totals = new Map<string, number>();
  for (const { occurrence } of assigned) totals.set(alike(occurrence), (totals.get(alike(occurrence)) ?? 0) + 1);
  assigned.forEach((slot, index) => numbered.set(slots[index], { ...slot.occurrence, n: slot.n, of: totals.get(alike(slot.occurrence))! }));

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
  const answerOf = (occurrence: Occurrence) => carriedAnswer(ctx.answers.who.get(rowsKey(occurrence)), occurrence, named.get(rowsKey(occurrence)));
  const toCandidates = (list: { id: number; name: string; birthdate?: string }[]) =>
    list.map((candidate) => ({ id: candidate.id, name: candidate.name, birthdate: candidate.birthdate ?? null }));

  // Events: our people are matched; an unknown one stays text in the event and gets a question. All are matched before
  // any answer is used: what the source says about one row decides whether the answers of its equals still hold.
  const matches = new Map<Slot, { playsFor: Side; match: ReturnType<typeof matchSourcePlayer> }>();
  const named = new Map<string, Record<string, number>>();
  for (const event of events) {
    if (event.side === null) continue;
    const { main, second } = eventSlots.get(event.sequence)!;
    for (const [person, slot] of [[event.player, main], [event.secondPlayer, second]] as const) {
      if (!person || !slot) continue;
      const playsFor = slot.content.role === "main" ? authorSide(event.kind, event.side) : event.side;
      // A coach's card stays text: no question, and no player's figures get it.
      if (ourEntry(sides, playsFor) === null || isCoachCard(observed, event.kind, playsFor, person.name)) continue;
      const match = matchSourcePlayer({ name: person.name, personId: person.personId, birthDate: null }, playerCtx(playsFor, new Set()));
      matches.set(slot, { playsFor, match });
      if (match.playerId === null) continue;
      const occurrence = numbered.get(slot)!;
      // Added to in place: it is complete before anything reads it.
      const known = named.get(rowsKey(occurrence));
      if (known) known[occurrence.n] = match.playerId;
      else named.set(rowsKey(occurrence), { [occurrence.n]: match.playerId });
    }
  }
  const eventRows: ProtocolEventRow[] = [];
  for (const event of events) {
    const entry = eventSlots.get(event.sequence)!;
    if (event.side === null) {
      const occurrence = numbered.get(entry.side!)!;
      const answered = carriedAnswer(ctx.answers.side.get(rowsKey(occurrence, "side")), occurrence);
      if (answered) {
        // The admin named the side (and maybe the person): the row is stored like any other, as the answer wrote it.
        const ours = ourEntry(sides, authorSide(event.kind, answered.side)) !== null;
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
    const person = (observedPerson: ObservedPerson | null, slot: Slot | undefined): { id: number | null; name: string | null } => {
      if (!observedPerson || !slot) return { id: null, name: null };
      const found = matches.get(slot);
      if (!found) return { id: null, name: observedPerson.name };
      const { playsFor, match } = found;
      const occurrence = numbered.get(slot)!;
      const id = match.playerId ?? answerOf(occurrence);
      if (id !== null) return { id, name: null };
      const others = named.get(rowsKey(occurrence));
      questions.push({ kind: "unknown_person", occurrence: others ? { ...occurrence, named: others } : occurrence, content: slot.content, deferred: null, candidates: toCandidates(match.candidates), pending: pendingOf(playsFor, observedPerson.name) });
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
      const occurrence = numbered.get(lineupSlots.get(`${side}|${row.sequence}`)!)!;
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
        kind: "unknown_person", occurrence, content: lineupSlots.get(`${side}|${row.sequence}`)!.content, deferred: deferredRow,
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

/** A waiting row as compared between versions: an event's place on the page is no part of it (canonicalProtocol). */
function deferredKey(row: DeferredRow): string {
  if (row.rowKind !== "event") return canonicalJson(row);
  const { sequence: _sequence, ...rest } = row.row;
  void _sequence;
  return canonicalJson({ rowKind: row.rowKind, row: rest });
}

/** The source's row a question is about, as compared to tell whether the admin has turned this question down. */
export function questionRow(after: unknown): string {
  const { content, deferred } = after as { content: RowContent; deferred: DeferredRow | null };
  return canonicalJson({ content, deferred: deferred ? deferredKey(deferred) : null });
}

/** Every waiting row of the stored version is still among the built ones, each as many times. */
export function coversDeferred(built: readonly DeferredRow[], stored: readonly DeferredRow[]): boolean {
  const left = built.map(deferredKey);
  return stored.every((row) => {
    const at = left.indexOf(deferredKey(row));
    if (at < 0) return false;
    left.splice(at, 1);
    return true;
  });
}

/**
 * A question as a proposal about the whole protocol keeps it, to ask it when the protocol is taken. Without the
 * candidates and the roster rows still unanswered: they move from run to run, and the version of the proposal and the
 * memory of a rejection are made of all it holds. The screen finds candidates anew; the next run that reads the
 * protocol fills both.
 */
export function keptQuestion({ kind, occurrence, content, deferred }: ProtocolQuestion) {
  return { kind, occurrence, content, deferred };
}
export type KeptQuestion = ReturnType<typeof keptQuestion>;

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

/**
 * Applied answers of one game, later ones over earlier ones. An answer given when there were fewer rows of a content
 * replaces the answers given when there were more: those rows are not the ones of then.
 */
export function answersOf(gameId: number | null, proposals: readonly StoredProposal[]): GameAnswers {
  const who = new Map<string, Map<number, Answered<number>>>();
  const side = new Map<string, Map<number, Answered<{ side: Side; personId: number | null }>>>();
  if (gameId === null) return { who, side };
  const applied = [...proposals].filter((proposal) => proposal.status === "applied").sort((a, b) => a.id - b.id);
  const collect = <Value>(into: Map<string, Map<number, Answered<Value>>>, prefix: string, valueOf: (proposal: StoredProposal) => Value | null) => {
    const found = applied.flatMap((proposal) => {
      const value = proposal.subjectKey.startsWith(prefix) ? valueOf(proposal) : null;
      if (value === null) return [];
      const rest = proposal.subjectKey.slice(prefix.length);
      const at = rest.lastIndexOf("|");
      const { of, named } = (proposal.before as { occurrence?: Occurrence } | null)?.occurrence ?? {};
      return [{ key: rest.slice(0, at), n: Number(rest.slice(at + 1)), of, named, value }];
    });
    for (const { key, n, of, named, value } of found) {
      // A question stored before the count was kept: there were at least as many rows as its highest answered number.
      const total = of ?? Math.max(...found.filter((other) => other.key === key && other.of === undefined).map((other) => other.n)) + 1;
      const rows = into.get(key) ?? new Map<number, Answered<Value>>();
      for (const [other, answer] of rows) if (answer.of > total) rows.delete(other);
      rows.set(n, { of: total, value, ...(named ? { named } : {}) });
      into.set(key, rows);
    }
  };
  collect(who, `who:game:${gameId}|`, (proposal) => proposal.answerPersonId);
  collect(side, `side:game:${gameId}|`, (proposal) => (proposal.answerSide ? { side: proposal.answerSide, personId: proposal.answerPersonId } : null));
  return { who, side };
}
