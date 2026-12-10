// Players and staff of our side in what a source shows. A player is picked by the sync itself only on a reliable sign:
//   1. the person's number in this source type (player_aliases external_id);
//   2. the full name with the exact birthdate, held by exactly one player whose date is not approximate;
//   3. exactly one player of that name (or name variant) among the candidates of this roster, only when that player is
//      listed by a roster page of this entry read whole in this run, the row's date does not say otherwise and the
//      player's date is not approximate. A roster row the admin typed in or pasted, and not on the page, is still a
//      namesake (two of them make a question) but is never picked by the name alone: an unlisted guest is possible.
// Signs 1 and 2 pointing at two people, a person already given to another row of the same roster, and a roster row of
// this run still waiting for its answer (a new namesake) all make a question. Opponents are not matched: their names
// stay text. Pure; candidates come from findCandidates of the shared preview.
import { nameKey, nameWords } from "@/lib/player-import";
import { findCandidates, hasApproximateDate, type PersonCandidate } from "@/lib/preview/person-match";
import type { SyncSnapshot } from "@/lib/sync/types";

/** A row the roster sign may point at: a player of the roster, or a row read in this run that is still a question. */
export type CandidateRosterRow =
  | { kind: "player"; playerId: number }
  | { kind: "pending"; sourceId: number; sequence: number; name: string; birthDate: string | null };

export type PlayerMatchContext = {
  sourceType: string;
  players: SyncSnapshot["players"];
  /** entry_rosters of the side's entry ∪ roster rows read in this run (unanswered ones included). */
  candidatesRoster: readonly CandidateRosterRow[];
  /** Players a roster page of this entry read whole in this run lists: the only ones the name sign may pick. */
  rosterListed: ReadonlySet<number>;
  /** Players already given to another row of the same roster or lineup. */
  takenIds: ReadonlySet<number>;
};

export type PlayerMatch = {
  playerId: number | null;
  candidates: PersonCandidate[];
  suggestedId: number | null;
  /** The roster row of this run that is a namesake still waiting for an answer. */
  pendingRosterRow?: number;
  /** Which sign picked the player; "question" when none did. */
  sign: "number" | "nameDate" | "roster" | "question";
};

type SourceRow = { name: string; personId: string | null; birthDate: string | null };

function playerByNumber(row: SourceRow, ctx: PlayerMatchContext): number | null {
  if (row.personId === null) return null;
  const found = ctx.players.filter((player) =>
    player.externalIds.some((id) => id.sourceType === ctx.sourceType && id.value === row.personId));
  return found.length === 1 ? found[0].id : null;
}

function playerByNameDate(row: SourceRow, candidates: readonly PersonCandidate[]): number | null {
  if (row.birthDate === null || nameWords(row.name).length < 2) return null;
  const sameDate = candidates.filter((candidate) => candidate.birthdate === row.birthDate);
  return sameDate.length === 1 && !sameDate[0].approximateDate ? sameDate[0].id : null;
}

type RosterSign = { playerId: number | null; pending: number | null };

function playerByRoster(row: SourceRow, ctx: PlayerMatchContext): RosterSign {
  const key = nameKey(row.name);
  if (nameWords(row.name).length < 2) return { playerId: null, pending: null };
  const players = new Map(ctx.players.map((player) => [player.id, player]));
  const ids = new Set<number>();
  let pending: number | null = null;
  for (const candidate of ctx.candidatesRoster) {
    if (candidate.kind === "pending") {
      // A namesake read in this run and not answered yet may be this person whatever its date says.
      if (nameKey(candidate.name) === key && (pending === null || candidate.sequence < pending)) pending = candidate.sequence;
      continue;
    }
    const player = players.get(candidate.playerId);
    if (player && (nameKey(player.name) === key || player.nameVariants.some((variant) => nameKey(variant) === key))) ids.add(player.id);
  }
  if (pending !== null || ids.size !== 1) return { playerId: null, pending };
  const [id] = ids;
  if (!ctx.rosterListed.has(id)) return { playerId: null, pending: null };
  const player = players.get(id)!;
  const fits = !ctx.takenIds.has(id) && !hasApproximateDate(player.adminNote) && (row.birthDate === null || row.birthDate === player.birthdate);
  return { playerId: fits ? id : null, pending: null };
}

export function matchSourcePlayer(row: SourceRow, ctx: PlayerMatchContext): PlayerMatch {
  const rosterIds = new Set(ctx.candidatesRoster.flatMap((candidate) => (candidate.kind === "player" ? [candidate.playerId] : [])));
  const candidates = findCandidates({ name: row.name, birthdate: row.birthDate }, ctx.players, rosterIds);
  const number = playerByNumber(row, ctx);
  const nameDate = playerByNameDate(row, candidates);
  const free = (id: number | null) => id !== null && !ctx.takenIds.has(id);
  const question = (pending?: number | null): PlayerMatch => {
    const [only] = candidates;
    const suggestible = candidates.length === 1 && !only.approximateDate && (row.birthDate === null || row.birthDate === only.birthdate)
      && (pending === null || pending === undefined);
    return {
      playerId: null, candidates, suggestedId: suggestible ? only.id : null, sign: "question",
      ...(pending === null || pending === undefined ? {} : { pendingRosterRow: pending }),
    };
  };
  if (number !== null && nameDate !== null && number !== nameDate) return question();
  if (number !== null) return free(number) ? { playerId: number, candidates, suggestedId: null, sign: "number" } : question();
  if (nameDate !== null) return free(nameDate) ? { playerId: nameDate, candidates, suggestedId: null, sign: "nameDate" } : question();
  const roster = playerByRoster(row, ctx);
  if (roster.playerId !== null) return { playerId: roster.playerId, candidates, suggestedId: null, sign: "roster" };
  return question(roster.pending);
}

/** Roster rows of this run, still unanswered, that carry this name: shown in a question next to the players. */
export function pendingNamesakes(name: string, candidatesRoster: readonly CandidateRosterRow[]): Extract<CandidateRosterRow, { kind: "pending" }>[] {
  const key = nameKey(name);
  return candidatesRoster
    .filter((candidate): candidate is Extract<CandidateRosterRow, { kind: "pending" }> => candidate.kind === "pending" && nameKey(candidate.name) === key)
    .sort((a, b) => a.sourceId - b.sourceId || a.sequence - b.sequence);
}

export type StaffMatch = { staffId: number | null; candidates: { id: number; name: string }[] };

/** Staff: the number in staff_aliases, or exactly one name (or name variant) among all staff. */
export function matchSourceStaff(
  name: string, staff: SyncSnapshot["staff"], sourceType: string, personId: string | null,
): StaffMatch {
  if (personId !== null) {
    const byNumber = staff.filter((person) => person.externalIds.some((id) => id.sourceType === sourceType && id.value === personId));
    if (byNumber.length === 1) return { staffId: byNumber[0].id, candidates: [{ id: byNumber[0].id, name: byNumber[0].name }] };
  }
  const key = nameKey(name);
  const byName = key === "" ? [] : staff.filter((person) =>
    nameKey(person.name) === key || person.nameVariants.some((variant) => nameKey(variant) === key));
  const candidates = byName.map((person) => ({ id: person.id, name: person.name })).sort((a, b) => a.id - b.id);
  return { staffId: byName.length === 1 ? byName[0].id : null, candidates };
}
