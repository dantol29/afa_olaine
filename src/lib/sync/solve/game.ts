// One decision per game group: what the sync writes by itself and what it only proposes.
//
// Consent: date, time, venue, score and penalties, status and protocol change only when every connection of the game
// was read, sees the game and gives the same value (for the protocol: every one read the protocol page). One not read,
// not in this run or not seeing the game — no change and no proposal (wait for a full run). All read but different —
// a "sources disagree" proposal per connection.
//
// For an agreed value v and the current c (the order of the checks matters):
//   v = c                          → open proposals about the field are closed as outdated;
//   the admin set the field last   → "manual_differs" (cleared by the admin counts as set);
//   cancelled / technical involved → always "late_change";
//   c empty (first fill)           → written (score, penalties, extra time, round, attendance; the protocol unless manual);
//   before the start               → date, time, venue, status, round, attendance written; score and protocol not;
//   within FRESH_WINDOW_MS         → written (the protocol only when complete);
//   after the window               → "late_change" ("protocol_changed" for the protocol).
// A value the source does not give (null) never clears a stored one.
// An open "read again" (`reread`, written by "Tā ir mūsu komanda" after a side moved from an opponent to our entry,
// or by the game card's "Nolasīt protokolu vēlreiz") lifts the window for the protocol: what changed is not the source, so a complete protocol replaces the
// stored one whatever the game's age; an incomplete or a manual one is proposed. Once the protocol was read and decided
// on, the "read again" is closed as applied; not read, it stays open until REREAD_EXPIRY_DAYS, then it is closed as
// outdated with a note. Pure.
import { canonicalJson, gameFieldKey, gameMissingKey, newGameKey, sameCanonical, sameGameKey, sidesKeyPart } from "@/lib/sync/keys";
import { identicalRows } from "@/lib/sync/group";
import { matchVenue } from "@/lib/sync/match/venues";
import { hasGameStarted, rigaInstant } from "@/lib/rules/time";
import {
  answersOf, buildProtocol, type BuiltProtocol, canonicalProtocol, coversDeferred, type DeferredRow, isEmptyProtocol, isProtocolComplete,
  isRereadExpired, keptQuestion, onlyAsks, type ProtocolQuestion, questionKey, storedDeferred,
} from "@/lib/sync/solve/protocol";
import type {
  GameBasis, GameDecision, GameField, GameGroup, GameRow, GameValues, GameWrite, KnownGame, Observation, ObservedGame,
  ProposalDraft, ProposalKind, ProposalRef, ProtocolRows, SideMatch, SideRef, SourceType, SyncSnapshot,
} from "@/lib/sync/types";

/** The freshness window: from the start of a game, the sync changes its result and protocol by itself this long. */
export const FRESH_WINDOW_MS = 48 * 60 * 60 * 1000;

export type Phase = "before" | "window" | "after";

export function gamePhase(row: Pick<GameRow, "date" | "startTime">, now: number): Phase {
  if (!hasGameStarted(row, now)) return "before";
  return now < rigaInstant(row.date, row.startTime) + FRESH_WINDOW_MS ? "window" : "after";
}

type FieldRule = "schedule" | "result" | "status" | "other";
const FIELD_RULES: Readonly<Record<GameField, FieldRule>> = {
  date: "schedule", startTime: "schedule", venueId: "schedule",
  score: "result", penalties: "result", extraTime: "result",
  status: "status", round: "other", attendance: "other",
};
/** Fields that change only on the consent of every connection of the game. */
const CONSENT_FIELDS: readonly GameField[] = ["date", "startTime", "venueId", "score", "penalties", "status"];
const FIELD_ORDER: readonly GameField[] = ["date", "startTime", "venueId", "score", "penalties", "extraTime", "status", "round", "attendance"];
const ALWAYS_PROPOSED_STATUSES = new Set(["cancelled", "technical"]);
const FIELD_PROPOSAL_KINDS: readonly ProposalKind[] = ["manual_differs", "late_change", "sources_disagree"];

type Score = { home: number; away: number };
type FieldValue = string | number | boolean | Score | null;

export function currentValue(row: GameRow, field: GameField): FieldValue {
  switch (field) {
    case "date": return row.date;
    case "startTime": return row.startTime;
    case "venueId": return row.venueId;
    case "score": return row.homeScore === null || row.awayScore === null ? null : { home: row.homeScore, away: row.awayScore };
    case "penalties": return row.homePenalties === null || row.awayPenalties === null ? null : { home: row.homePenalties, away: row.awayPenalties };
    case "extraTime": return row.extraTime;
    case "status": return row.status;
    case "round": return row.round;
    case "attendance": return row.attendance;
  }
}

export function fieldColumns(field: GameField, value: FieldValue): Partial<GameValues> {
  switch (field) {
    case "date": return { date: value as string };
    case "startTime": return { startTime: value as string };
    case "venueId": return { venueId: value as number };
    case "score": return { homeScore: (value as Score).home, awayScore: (value as Score).away };
    case "penalties": return { homePenalties: (value as Score).home, awayPenalties: (value as Score).away };
    case "extraTime": return { extraTime: value as boolean };
    case "status": return { status: value as GameRow["status"] };
    case "round": return { round: value as string };
    case "attendance": return { attendance: value as number };
  }
}

const isEmptyValue = (field: GameField, value: FieldValue) => value === null || (field === "extraTime" && value === false);

export type FieldOutcome = { kind: "none" } | { kind: "close" } | { kind: "write" } | { kind: "propose"; proposal: "manual_differs" | "late_change" };

/** The table above for one field. `agreed` is the value all connections gave; null — the source says nothing. */
export function decideField(field: GameField, agreed: FieldValue, current: FieldValue, manual: boolean, phase: Phase): FieldOutcome {
  if (agreed === null) return { kind: "none" };
  if (sameCanonical(agreed, current)) return { kind: "close" };
  const rule = FIELD_RULES[field];
  // Cancelled and technical are always a late change to confirm, whoever set the status last.
  if (rule === "status" && (ALWAYS_PROPOSED_STATUSES.has(String(agreed)) || ALWAYS_PROPOSED_STATUSES.has(String(current)))) {
    return { kind: "propose", proposal: "late_change" };
  }
  if (manual) return { kind: "propose", proposal: "manual_differs" };
  if (rule === "status") {
    return phase === "after" ? { kind: "propose", proposal: "late_change" } : { kind: "write" };
  }
  if ((rule === "result" || rule === "other") && isEmptyValue(field, current)) return { kind: "write" };
  if (phase === "before") return rule === "result" ? { kind: "none" } : { kind: "write" };
  if (phase === "window") return { kind: "write" };
  return { kind: "propose", proposal: "late_change" };
}

// ---------------------------------------------------------------------------

/** What one connection says about each field of the game. */
type SourceValues = Record<GameField, FieldValue | undefined> & { venueText: string | null; venueUnknown: boolean };

function sourceValues(game: ObservedGame, venues: SyncSnapshot["venues"]): SourceValues {
  const venue = matchVenue(game.venueText, venues);
  const protocol = game.protocol.kind === "read" ? game.protocol.protocol : null;
  return {
    date: game.date, startTime: game.time,
    venueId: venue.kind === "venue" ? venue.venueId : null, venueText: game.venueText, venueUnknown: venue.kind === "unknown" || venue.kind === "many",
    score: game.score, penalties: game.shootout, status: game.status, round: game.round,
    // Only a read protocol says anything about extra time and attendance.
    extraTime: protocol ? protocol.extraTime : undefined, attendance: protocol ? protocol.attendance : undefined,
  };
}

/**
 * One observation as a question about a new game shows it. It also carries what an answer needs to create the game
 * from it: the matched sides, the venue found by name, and the protocol address of the link.
 */
export function summary(observation: Observation, venues: SyncSnapshot["venues"]) {
  const { game } = observation;
  const venue = matchVenue(game.venueText, venues);
  return {
    sourceId: game.sourceId, externalId: game.externalId, date: game.date, time: game.time, home: game.home.name,
    away: game.away.name, venueText: game.venueText, score: game.score, status: game.status,
    sides: observation.sides, venueId: venue.kind === "venue" ? venue.venueId : null, protocolUrl: game.protocolUrl,
  };
}

export type ObservationSummary = ReturnType<typeof summary>;

const MESSAGES: Readonly<Record<ProposalKind, string>> = {
  manual_differs: "Avotā cita vērtība nekā jūsu labojumā",
  late_change: "Avots mainīja jau aizpildītu vērtību pēc svaiguma loga",
  sources_disagree: "Avoti nesaskan",
  protocol_changed: "Protokols avotā mainījies",
  game_missing: "Spēle pazudusi no avota",
  unknown_opponent: "Kas tas ir? Nezināms pretinieks",
  looks_like_us: "Izskatās pēc mūsu pieteikuma",
  id_conflict: "Nosaukums un numurs norāda uz dažādiem ierakstiem",
  unknown_venue: "Kur tas ir? Nezināma vieta",
  our_team_unknown: "Kura komanda ir mūsu?",
  unknown_person: "Kas tas ir?",
  side_unknown: "Kurai pusei?",
  roster_missing: "Spēlētājs pazudis no pieteikuma avotā",
  same_game: "Tā ir šī spēle?",
  no_time: "Jaunai spēlei nav laika",
  no_venue: "Jaunai spēlei nav vietas",
  new_game_variant: "Kurš variants?",
  same_time: "Divas spēles vienā laikā: divas vai viena?",
  logo_manual: "Pretinieka logo avotā mainījies",
  reread: "Spēli vajag nolasīt vēlreiz",
};

export function draft(kind: ProposalKind, fields: Omit<ProposalDraft, "kind" | "message"> & { message?: string }): ProposalDraft {
  return { kind, message: fields.message ?? MESSAGES[kind], ...fields };
}

const minimum = (ids: readonly number[]) => Math.min(...ids);

const draftOrder = (a: ProposalDraft, b: ProposalDraft) =>
  a.sourceId - b.sourceId || a.kind.localeCompare(b.kind) || a.subjectKey.localeCompare(b.subjectKey)
  || canonicalJson(a.newGameKey ?? null).localeCompare(canonicalJson(b.newGameKey ?? null));

/** One draft per connection, kind and key (the first wins), in a fixed order. */
export function uniqueDrafts(drafts: readonly ProposalDraft[]): ProposalDraft[] {
  const seen = new Set<string>();
  return drafts.filter((proposal) => {
    const key = `${proposal.sourceId}|${proposal.kind}|${proposal.subjectKey}|${canonicalJson(proposal.newGameKey ?? null)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).sort(draftOrder);
}

const uniqueRefs = (refs: readonly ProposalRef[]): ProposalRef[] => {
  const byKey = new Map(refs.map((ref) => [`${ref.sourceId}|${ref.kind}|${ref.subjectKey}`, ref]));
  return [...byKey.values()].sort((a, b) => a.sourceId - b.sourceId || a.subjectKey.localeCompare(b.subjectKey) || a.kind.localeCompare(b.kind));
};

function protocolOf(observation: Observation) {
  return observation.game.protocol.kind === "read" ? observation.game.protocol.protocol : null;
}

type PlannedProtocol = { built: BuiltProtocol; canonical: string; feedMissing: boolean };

function planProtocols(group: GameGroup, observations: Observation[], snapshot: SyncSnapshot, sides: [SideMatch, SideMatch], sourceType: SourceType): PlannedProtocol[] | null {
  const answers = answersOf(group.gameId, snapshot.proposals);
  const planned: PlannedProtocol[] = [];
  for (const observation of observations) {
    const protocol = protocolOf(observation);
    if (!protocol) return null;
    const built = buildProtocol(protocol, sides, { sourceType, snapshot, context: group.context, answers });
    planned.push({ built, canonical: canonicalProtocol(built.rows) + canonicalJson(built.deferred), feedMissing: protocol.events === null });
  }
  return planned;
}

/** The questions of a built protocol as drafts (`fromWrite`: the version comes from the replacement written with them). */
export function questionDrafts(questions: readonly ProtocolQuestion[], sourceId: number, gameId: number | null, version: number | null, fromWrite: boolean): ProposalDraft[] {
  return questions.map((question) => {
    const before = { version, occurrence: question.occurrence };
    const after = { content: question.content, deferred: question.deferred, candidates: question.candidates, pending: question.pending };
    const fromWriteFlag = fromWrite ? { versionFromWrite: true as const } : {};
    if (gameId === null) {
      return draft(question.kind, {
        sourceId, gameId: null, subjectKey: "", before, after, ...fromWriteFlag,
        newGameKey: { kind: question.kind === "side_unknown" ? "side" : "who", occurrence: question.occurrence },
      });
    }
    return draft(question.kind, { sourceId, gameId, subjectKey: questionKey(gameId, question), before, after, ...fromWriteFlag });
  });
}

function openRefs(snapshot: SyncSnapshot, test: (proposal: SyncSnapshot["proposals"][number]) => boolean): ProposalRef[] {
  return snapshot.proposals
    .filter((proposal) => proposal.status === "open" && test(proposal))
    .map((proposal) => ({ sourceId: proposal.sourceId, subjectKey: proposal.subjectKey, kind: proposal.kind }))
    .sort((a, b) => a.sourceId - b.sourceId || a.subjectKey.localeCompare(b.subjectKey) || a.kind.localeCompare(b.kind));
}

/** One observation per connection: the first in the fixed order (a read never gives one game twice). */
function perConnection(group: GameGroup): Map<number, Observation> {
  const result = new Map<number, Observation>();
  for (const observation of group.observations) if (!result.has(observation.game.sourceId)) result.set(observation.game.sourceId, observation);
  return result;
}

const sourceTypeOf = (group: GameGroup, snapshot: SyncSnapshot, sourceId: number): SourceType =>
  snapshot.connections.find((conn) => conn.sourceId === sourceId)?.type ?? group.observations[0]?.game.sourceType ?? "lff";

function questionOnly(group: GameGroup, kind: ProposalKind, subjectKey: string, before: unknown, after: unknown): GameDecision {
  const observers = [...new Set(group.observations.map((observation) => observation.game.sourceId))];
  const actor = minimum(observers);
  return {
    groupKey: group.key, gameId: null, actorSourceId: actor,
    basis: { kind: "new", sourceIds: observers, links: [], date: group.observations[0].game.date, sides: group.sides as [SideRef, SideRef] },
    writes: [], proposals: [draft(kind, { sourceId: actor, gameId: null, subjectKey, before, after })], seen: [], close: [],
  };
}

export const storedSide = (entryId: number | null, opponentId: number | null): SideRef =>
  (entryId !== null ? { kind: "entry", entryId } : { kind: "opponent", opponentId: opponentId! });

const isRef = (side: SideMatch): side is SideRef => side.kind === "entry" || side.kind === "opponent";
const knownGameOf = (snapshot: SyncSnapshot, id: number) => snapshot.games.find((game) => game.id === id)!;

/** The decision for one group; also the recalculation after the basis of a write changed. */
export function planGroup(group: GameGroup, snapshot: SyncSnapshot, now: number): GameDecision {
  const decision = decideGroup(group, snapshot, now);
  // A proposal re-drafted or closed is not also merely "seen".
  const refKey = (ref: ProposalRef) => `${ref.sourceId}|${ref.kind}|${ref.subjectKey}`;
  const drafted = new Set(decision.proposals.map(refKey));
  const closed = uniqueRefs(decision.close);
  const applied = uniqueRefs(decision.applied ?? []);
  const expired = uniqueRefs(decision.expired ?? []);
  const closedKeys = new Set([...closed, ...applied, ...expired].map(refKey));
  const seen = uniqueRefs(decision.seen).filter((ref) => !drafted.has(refKey(ref)) && !closedKeys.has(refKey(ref)));
  return {
    ...decision, proposals: uniqueDrafts(decision.proposals), close: closed.filter((ref) => !drafted.has(refKey(ref))), seen,
    ...(applied.length > 0 ? { applied } : {}), ...(expired.length > 0 ? { expired } : {}),
  };
}

function decideGroup(group: GameGroup, snapshot: SyncSnapshot, now: number): GameDecision {
  const first = group.observations[0];
  if (group.question === "sameTime") {
    const sides = sidesKeyPart(first.sides, [first.game.home.name, first.game.away.name]);
    // «It is one game» is offered only when every connection that repeats a row repeats it exactly. Kept in `before`:
    // `after` is what a rejection is remembered by.
    const repeated = group.connections.map((sourceId) => group.observations.filter((observation) => observation.game.sourceId === sourceId))
      .filter((rows) => rows.length > 1);
    // Not while a side is unknown: its name is in the subject key, and the answer would be lost once it is matched.
    const identical = first.sides.every(isRef) && repeated.length > 0 && repeated.every((rows) => identicalRows(rows.map((observation) => observation.game)));
    return questionOnly(group, "same_time", newGameKey({ ...first.game, externalId: null }, sides), identical ? { identical: true } : null,
      { observations: group.observations.map((observation) => summary(observation, snapshot.venues)) });
  }
  if (group.question === "sameGame") {
    const sides = sidesKeyPart(first.sides, [first.game.home.name, first.game.away.name]);
    const candidates = (group.candidateGameIds ?? []).map((id) => {
      const { row } = knownGameOf(snapshot, id);
      // reversed: stored with home and away the other way round. A "yes" only links the game; the next run finds it by
      // the link and turns the observation before writing into it (group.ts).
      // What the question shows of the game: a "yes" is refused once any of it changed (proposals/answer.ts).
      return {
        gameId: id, date: row.date, time: row.startTime, venueId: row.venueId, reversed: group.reversedCandidateIds?.includes(id) === true,
        home: storedSide(row.homeEntryId, row.homeOpponentId), away: storedSide(row.awayEntryId, row.awayOpponentId),
      };
    });
    return questionOnly(group, "same_game", sameGameKey(first.game, sides), { candidates }, { observations: group.observations.map((observation) => summary(observation, snapshot.venues)) });
  }
  return group.gameId === null ? planNewGame(group, snapshot) : planKnownGame(group, knownGameOf(snapshot, group.gameId), snapshot, now);
}

// ---------------------------------------------------------------------------

function planNewGame(group: GameGroup, snapshot: SyncSnapshot): GameDecision {
  const observations = [...perConnection(group).values()];
  const observers = observations.map((observation) => observation.game.sourceId);
  const actor = minimum(observers);
  const first = observations[0];
  const sides = first.sides;
  const sidesText = sidesKeyPart(sides, [first.game.home.name, first.game.away.name]);
  const decision: GameDecision = {
    groupKey: group.key, gameId: null, actorSourceId: actor,
    basis: { kind: "new", sourceIds: observers, links: [], date: first.game.date, sides: sides as [SideRef, SideRef] },
    writes: [], proposals: [], seen: [], close: [],
  };
  // An unknown side or venue is asked about by name (plan.ts); the game waits for the answer.
  if (!observations.every((observation) => isRef(observation.sides[0]) && isRef(observation.sides[1]))) return decision;
  const values = observations.map((observation) => sourceValues(observation.game, snapshot.venues));
  const key = newGameKey(first.game, sidesText);
  const ask = (kind: ProposalKind) => ({ ...decision, proposals: [draft(kind, { sourceId: actor, gameId: null, subjectKey: key, before: null, after: { observations: group.observations.map((observation) => summary(observation, snapshot.venues)) } })] });
  const differs = (pick: (value: SourceValues) => unknown) => values.some((value) => !sameCanonical(pick(value), pick(values[0])));
  if (observations.some((observation) => !sameCanonical(observation.sides, sides)) || differs((value) => value.date) || differs((value) => value.startTime)
    || differs((value) => value.venueText === null ? null : value.venueId ?? `?${value.venueText}`)) return ask("new_game_variant");
  if (values[0].startTime === null) return ask("no_time");
  if (values[0].venueText === null) return ask("no_venue");
  if (values[0].venueId === null) return decision;

  const refs = sides as [SideRef, SideRef];
  const agreed = (field: GameField): FieldValue => (differs((value) => value[field] ?? null) ? null : (values[0][field] ?? null));
  const status = agreed("status") as GameRow["status"] | null;
  const row: GameValues = {
    homeEntryId: refs[0].kind === "entry" ? refs[0].entryId : null, homeOpponentId: refs[0].kind === "opponent" ? refs[0].opponentId : null,
    awayEntryId: refs[1].kind === "entry" ? refs[1].entryId : null, awayOpponentId: refs[1].kind === "opponent" ? refs[1].opponentId : null,
    venueId: values[0].venueId as number, date: first.game.date, startTime: values[0].startTime as string, endTime: null,
    homeScore: null, awayScore: null, extraTime: false, homePenalties: null, awayPenalties: null,
    // A cancellation or a technical result is never written by itself, not even on a new game.
    status: status === "postponed" ? "postponed" : "normal",
    round: null, playersPerSide: null, periods: null, periodMinutes: null, attendance: null, notes: null,
  };
  // First fill: a connection that says nothing about a field leaves it to the others. What is said alike is written;
  // different values are a proposal about the created game, a choice between the values given only.
  for (const field of ["score", "penalties", "extraTime", "round", "attendance"] as const) {
    const given = observations.flatMap((observation, index) => {
      const value = values[index][field] ?? null;
      return value === null ? [] : [{ sourceId: observation.game.sourceId, value }];
    });
    if (given.some((entry) => !sameCanonical(entry.value, given[0].value))) {
      decision.proposals.push(...given.map(({ sourceId, value }) => draft("sources_disagree", {
        sourceId, gameId: null, subjectKey: "", newGameKey: { kind: "field", field }, before: null, after: { value, values: given },
      })));
    } else if (given.length > 0) Object.assign(row, fieldColumns(field, given[0].value));
  }
  if (status !== null && ALWAYS_PROPOSED_STATUSES.has(status)) {
    decision.proposals.push(draft("late_change", { sourceId: actor, gameId: null, subjectKey: "", newGameKey: { kind: "field", field: "status" }, before: "normal", after: status }));
  }
  decision.writes.push({ kind: "create", values: row });
  for (const observation of observations) {
    decision.writes.push({ kind: "linkAdd", sourceId: observation.game.sourceId, externalId: observation.game.externalId, url: observation.game.protocolUrl });
  }
  decision.basis = {
    kind: "new", sourceIds: observers, date: row.date, sides: refs,
    links: observations.flatMap((observation) => (observation.game.externalId === null ? [] : [{ sourceId: observation.game.sourceId, externalId: observation.game.externalId }])),
  };

  const planned = planProtocols(group, observations, snapshot, sides, sourceTypeOf(group, snapshot, actor));
  if (planned) {
    if (planned.every((plan) => plan.canonical === planned[0].canonical)) {
      // Also a protocol of deferred rows only is written (empty): the replacement mark is the version its questions name.
      const { rows, questions } = planned[0].built;
      if (!isEmptyProtocol(rows) || questions.length > 0) {
        decision.writes.push({ kind: "replaceProtocol", protocol: rows });
        decision.proposals.push(...questionDrafts(questions, actor, null, null, true));
      }
    } else {
      decision.proposals.push(...protocolDisagreement(observations, planned, null));
    }
  }
  return decision;
}

/**
 * One "sources disagree" per connection about the protocol. `stored` (a known game): its protocol and version are the
 * proposal's "was", so taking one connection's protocol is refused once the stored one changed meanwhile.
 */
function protocolDisagreement(
  observations: Observation[], planned: PlannedProtocol[], gameId: number | null,
  stored?: Pick<KnownGame, "protocol" | "protocolVersion"> & { waiting: DeferredRow[] },
): ProposalDraft[] {
  // The questions travel with each value: taking a connection's protocol asks them at once, so its deferred rows (kept
  // only in questions) are not lost.
  const values = observations.map((observation, index) => ({
    sourceId: observation.game.sourceId,
    value: { rows: planned[index].built.rows, deferred: planned[index].built.deferred, questions: planned[index].built.questions.map(keptQuestion) },
  }));
  // As for fields: the connection whose protocol is the stored one (taken by the admin) proposes nothing.
  const isStored = (index: number) => stored !== undefined && canonicalProtocol(planned[index].built.rows) === canonicalProtocol(stored.protocol);
  const before = stored === undefined ? null : { version: stored.protocolVersion, rows: stored.protocol, ...(stored.waiting.length > 0 ? { deferred: stored.waiting } : {}) };
  return observations.flatMap((observation, index) => (isStored(index) ? [] : [draft("sources_disagree", {
    sourceId: observation.game.sourceId, gameId,
    ...(gameId === null ? { subjectKey: "", newGameKey: { kind: "field" as const, field: "protocol" } } : { subjectKey: gameFieldKey(gameId, "protocol") }),
    before, after: { value: values[index].value, values },
  })]));
}

// ---------------------------------------------------------------------------

function planKnownGame(group: GameGroup, known: KnownGame, snapshot: SyncSnapshot, now: number): GameDecision {
  const observed = perConnection(group);
  const observers = [...observed.keys()].sort((a, b) => a - b);
  const actor = observers.length > 0 ? minimum(observers) : minimum(group.connections);
  const row = known.row;
  const phase = gamePhase(row, now);
  // What the decision read: the fields it may change, as stored now.
  const basisValues: Partial<GameRow> = {
    date: row.date, startTime: row.startTime, venueId: row.venueId, homeScore: row.homeScore, awayScore: row.awayScore,
    homePenalties: row.homePenalties, awayPenalties: row.awayPenalties, extraTime: row.extraTime, status: row.status,
    round: row.round, attendance: row.attendance,
  };
  const basis: GameBasis = { kind: "known", gameId: known.id, values: basisValues, lastAuditId: known.lastAuditId, sourceIds: observers };
  const writes: GameWrite[] = [];
  const proposals: ProposalDraft[] = [];
  const close: ProposalRef[] = [];
  const seen: ProposalRef[] = [];

  // Links: a connection that sees the game by number or by date gets its link; a known link is marked seen. A link
  // without a number gets the number the source now gives; a number the source stopped showing is kept.
  for (const sourceId of observers) {
    const observation = observed.get(sourceId)!;
    const link = known.links.find((candidate) => candidate.sourceId === sourceId);
    if (link) {
      writes.push({ kind: "linkSeen", sourceId, url: observation.game.protocolUrl ?? link.url });
      if (link.externalId === null && observation.game.externalId !== null) writes.push({ kind: "linkNumber", sourceId, externalId: observation.game.externalId });
    } else writes.push({ kind: "linkAdd", sourceId, externalId: observation.game.externalId, url: observation.game.protocolUrl });
  }

  // Missing: only a connection that read its whole list says a game is gone; a cancelled game is not asked about.
  for (const link of known.links) {
    const state = group.context.states.get(link.sourceId);
    const enabled = snapshot.connections.find((conn) => conn.sourceId === link.sourceId)?.enabled === true;
    if (!enabled || observed.has(link.sourceId) || group.maybeSeenBy?.includes(link.sourceId) || state?.state !== "read" || state.list !== "full" || row.status === "cancelled") continue;
    proposals.push(draft("game_missing", { sourceId: link.sourceId, gameId: known.id, subjectKey: gameMissingKey(known.id), before: row, after: { aliveIn: observers } }));
  }

  const everyoneSees = group.connections.length > 0 && group.connections.every((sourceId) =>
    group.context.states.get(sourceId)?.state === "read" && observed.has(sourceId));
  // An awarded result has no mark in the list: only its protocol page (a committee decision) says «technical». A list
  // row without marks, read without its protocol, says nothing about a stored technical status, so it never offers
  // to take it back.
  const values = new Map(observers.map((sourceId) => {
    const game = observed.get(sourceId)!.game;
    const own = sourceValues(game, snapshot.venues);
    return [sourceId, row.status === "technical" && game.status === "normal" && game.protocol.kind !== "read" ? { ...own, status: undefined } : own];
  }));
  const update: Partial<GameValues> = {};
  const fieldRefs = (field: string) => openRefs(snapshot, (proposal) => proposal.subjectKey === gameFieldKey(known.id, field) && FIELD_PROPOSAL_KINDS.includes(proposal.kind));
  // A field this run cannot decide keeps its open proposals as they are (the sweep would otherwise close them).
  const keep = (field: string) => seen.push(...fieldRefs(field));
  // After a whole read of every connection, a value its connection no longer gives is withdrawn: its variant closes.
  const keepGiven = (field: GameField) => {
    for (const ref of fieldRefs(field)) {
      const open = snapshot.proposals.find((proposal) => proposal.status === "open" && proposal.sourceId === ref.sourceId
        && proposal.kind === ref.kind && proposal.subjectKey === ref.subjectKey)!;
      const offered = open.kind === "sources_disagree" ? (open.after as { value?: unknown } | null)?.value : open.after;
      (sameCanonical(values.get(ref.sourceId)?.[field] ?? null, offered ?? null) ? seen : close).push(ref);
    }
  };

  for (const field of FIELD_ORDER) {
    const consent = CONSENT_FIELDS.includes(field);
    const givers = observers.filter((sourceId) => values.get(sourceId)![field] !== undefined);
    const given = givers.map((sourceId) => ({ sourceId, value: values.get(sourceId)![field] ?? null }));
    if ((consent && !everyoneSees) || givers.length === 0) {
      keep(field);
      continue;
    }
    // Fields without consent only wait: nothing about them is withdrawn here.
    const wait = consent ? keepGiven : keep;
    if (given.every((entry) => entry.value === null)) {
      wait(field);
      continue;
    }
    if (field === "venueId" && givers.some((sourceId) => values.get(sourceId)!.venueUnknown)) {
      wait(field);
      continue;
    }
    // One connection says nothing (no time, no venue): nothing to choose between yet, and empty never clears a value.
    if (given.some((entry) => entry.value === null)) {
      wait(field);
      continue;
    }
    const current = currentValue(row, field);
    if (given.some((entry) => !sameCanonical(entry.value, given[0].value))) {
      // Consent fields ask with every value; the others (round, attendance, extra time) just wait.
      if (consent) {
        // A connection whose value is already stored proposes nothing: after "take this one" the chosen connection's
        // proposal would otherwise come back on the next run.
        proposals.push(...given.filter((entry) => !sameCanonical(entry.value, current)).map((entry) => draft("sources_disagree", {
          sourceId: entry.sourceId, gameId: known.id, subjectKey: gameFieldKey(known.id, field), before: current, after: { value: entry.value, values: given },
        })));
        // Only what is asked anew above stays open (planGroup drops it from `close`): the rest is no longer given.
        close.push(...fieldRefs(field));
      } else keep(field);
      continue;
    }
    const agreed = given[0].value;
    const outcome = decideField(field, agreed, current, known.manualFields.includes(field), phase);
    if (outcome.kind === "close") close.push(...fieldRefs(field));
    else if (outcome.kind === "write") {
      Object.assign(update, fieldColumns(field, agreed));
      close.push(...fieldRefs(field));
    } else if (outcome.kind === "propose") {
      const owners = givers.filter((sourceId) => sameCanonical(values.get(sourceId)![field] ?? null, agreed));
      proposals.push(draft(outcome.proposal, { sourceId: minimum(owners), gameId: known.id, subjectKey: gameFieldKey(known.id, field), before: current, after: agreed }));
      // The other kind about the same field (an old disagreement, a late change now manual) is no longer right.
      close.push(...fieldRefs(field).filter((ref) => ref.kind !== outcome.proposal));
    } else keep(field);
  }
  if (Object.keys(update).length > 0) writes.push({ kind: "update", fields: update });

  const protocolDecision = everyoneSees ? planKnownProtocol(group, known, snapshot, phase, [...observed.values()], update, now) : null;
  const expired = openRefs(snapshot, (proposal) => proposal.gameId === known.id && isRereadExpired(proposal, now));
  const applied: ProposalRef[] = [];
  if (protocolDecision) {
    writes.push(...protocolDecision.writes);
    proposals.push(...protocolDecision.proposals);
    close.push(...protocolDecision.close);
    seen.push(...protocolDecision.seen);
    applied.push(...protocolDecision.applied);
  } else {
    // The protocol was not compared: its questions and proposals stay as they are, even where one connection read it
    // (an open "read again" too: it waits for a run that reads the protocol).
    seen.push(...protocolQuestionRefs(snapshot, known.id), ...protocolFieldRefs(snapshot, known.id));
  }
  return {
    groupKey: group.key, gameId: known.id, actorSourceId: actor, basis, writes, proposals, seen, close, ...(applied.length > 0 ? { applied } : {}),
    ...(expired.length > 0 ? { expired } : {}),
  };
}

type ProtocolDecision = { writes: GameWrite[]; proposals: ProposalDraft[]; close: ProposalRef[]; seen: ProposalRef[]; applied: ProposalRef[] };

/** Open proposals about the protocol as a whole ("protocol changed", "sources disagree"). */
function protocolFieldRefs(snapshot: SyncSnapshot, gameId: number, kinds?: readonly ProposalKind[]): ProposalRef[] {
  return openRefs(snapshot, (proposal) => proposal.subjectKey === gameFieldKey(gameId, "protocol") && (kinds === undefined || kinds.includes(proposal.kind)));
}

/** Open "who is it?" / "which side?" questions of one game. */
function protocolQuestionRefs(snapshot: SyncSnapshot, gameId: number): ProposalRef[] {
  return openRefs(snapshot, (proposal) => proposal.gameId === gameId && (proposal.kind === "unknown_person" || proposal.kind === "side_unknown"));
}

function planKnownProtocol(
  group: GameGroup, known: KnownGame, snapshot: SyncSnapshot, phase: Phase, observations: Observation[], update: Partial<GameValues>,
  now: number,
): ProtocolDecision | null {
  const actor = minimum(observations.map((observation) => observation.game.sourceId));
  const sides = group.sides;
  const planned = planProtocols(group, observations, snapshot, sides, sourceTypeOf(group, snapshot, actor));
  const whoRefs = () => protocolQuestionRefs(snapshot, known.id);
  if (!planned) return null;
  // Read and decided on below in every branch: an open "read again" of the game is done.
  const applied = openRefs(snapshot, (proposal) => proposal.gameId === known.id && proposal.kind === "reread" && !isRereadExpired(proposal, now));
  const rereading = applied.length > 0;
  const orders = snapshot.proposals.filter((proposal) => proposal.status === "open" && proposal.gameId === known.id && proposal.kind === "reread" && !isRereadExpired(proposal, now));
  const askingOnly = rereading && orders.every(onlyAsks);
  if (planned.some((plan) => plan.canonical !== planned[0].canonical)) {
    // The connection whose protocol is the stored one (taken by the admin) still asks about its own rows.
    const stored = planned.findIndex((plan) => canonicalProtocol(plan.built.rows) === canonicalProtocol(known.protocol));
    const questions = stored < 0 ? [] : questionDrafts(planned[stored].built.questions, actor, known.id, known.protocolVersion, false);
    const asked = new Set(questions.map((question) => question.subjectKey));
    return {
      writes: [], close: [],
      proposals: [...protocolDisagreement(observations, planned, known.id, { ...known, waiting: storedDeferred(known.id, snapshot.proposals) }), ...questions],
      seen: [...whoRefs().filter((ref) => !asked.has(ref.subjectKey)), ...protocolFieldRefs(snapshot, known.id, ["protocol_changed"])], applied,
    };
  }
  const { built, feedMissing } = planned[0];
  const protocolKey = gameFieldKey(known.id, "protocol");
  const closeProtocolChanged = () => protocolFieldRefs(snapshot, known.id);
  const waitingNow = storedDeferred(known.id, snapshot.proposals);
  // A row waiting for its person is part of the stored protocol too: one gone from the source is a change.
  if (canonicalProtocol(built.rows) === canonicalProtocol(known.protocol) && coversDeferred(built.deferred, waitingNow)) {
    // Same protocol: its questions are confirmed with the current version.
    return { writes: [], proposals: questionDrafts(built.questions, actor, known.id, known.protocolVersion, false), close: closeProtocolChanged(), seen: [], applied };
  }
  const replace = (): ProtocolDecision => {
    const proposals = questionDrafts(built.questions, actor, known.id, null, true);
    const keep = new Set(proposals.map((proposal) => proposal.subjectKey));
    const stale = whoRefs().filter((ref) => !keep.has(ref.subjectKey));
    return { writes: [{ kind: "replaceProtocol", protocol: built.rows }], proposals, close: [...closeProtocolChanged(), ...stale], seen: [], applied };
  };
  const propose = (): ProtocolDecision => ({
    writes: [], close: protocolFieldRefs(snapshot, known.id, ["sources_disagree"]), seen: whoRefs(), applied,
    proposals: [draft("protocol_changed", {
      sourceId: actor, gameId: known.id, subjectKey: protocolKey,
      before: { version: known.protocolVersion, rows: known.protocol, deferred: waitingNow },
      after: { rows: built.rows, deferred: built.deferred, questions: built.questions.map(keptQuestion) },
    })],
  });
  if (known.protocolManual) return propose();
  // Before every branch that writes: a "read again with confirmation" never writes by itself, an empty protocol too.
  if (askingOnly) return propose();
  if (isEmptyProtocol(known.protocol) && waitingNow.length === 0) return replace();
  // The window does not apply to a "read again": the source did not change, our side did.
  if (!rereading && phase === "before") return { writes: [], proposals: [], close: [], seen: [...whoRefs(), ...protocolFieldRefs(snapshot, known.id)], applied: [] };
  if (!rereading && phase === "after") return propose();
  const score = update.homeScore !== undefined ? { home: update.homeScore as number, away: update.awayScore as number } : currentValue(known.row, "score") as Score | null;
  const complete = isProtocolComplete({
    rows: built.rows, deferred: built.deferred, feedMissing, stored: known.protocol,
    storedDeferred: waitingNow, score, technical: (update.status ?? known.row.status) === "technical",
  });
  return complete ? replace() : propose();
}

export type { ProtocolRows };
