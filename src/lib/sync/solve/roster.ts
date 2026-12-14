// The roster of an entry read from its source (LFF team page): which rows are which of our players, what is written by
// itself and what is asked. A row picked on a reliable sign gets its entry roster row when it has none (a safe new
// thing) and its position unless the admin set the position; the person's number in the source is remembered as a
// player alias. Every other row is a "who is it?" question; a player of the entry with a number of this source who is
// not on a wholly read roster is "missing from the roster" (never removed by itself). Pure.
import { entryRosterKey, whoEntryKey } from "@/lib/sync/keys";
import { matchSourcePlayer, type CandidateRosterRow } from "@/lib/sync/match/people";
import { draft } from "@/lib/sync/solve/game";
import type {
  ObservedRosterRow, ProposalDraft, RosterDecision, RosterWrite, RunRosterRow, SourceType, SyncSnapshot,
} from "@/lib/sync/types";

const pickedOnce = (ids: readonly (number | null)[], id: number | null) => id !== null && ids.filter((other) => other === id).length === 1;

/**
 * Who each roster row is. Two passes, so the order of the rows never matters: first the reliable signs (number, name +
 * exact date) for every row; then, for the rest, one name match among the entry's roster and this read's other rows.
 * One person given to two rows in the same pass leaves both rows questions.
 */
export function matchRunRoster(
  entryId: number, sourceId: number, rows: readonly ObservedRosterRow[], complete: boolean,
  snapshot: Pick<SyncSnapshot, "players" | "entryRosters">, sourceType: SourceType,
): RunRosterRow[] {
  const stored: CandidateRosterRow[] = (snapshot.entryRosters.get(entryId) ?? []).map((row) => ({ kind: "player", playerId: row.playerId }));
  const base = { sourceType, players: snapshot.players, takenIds: new Set<number>() };
  const first = rows.map((row) => {
    const match = matchSourcePlayer({ name: row.name, personId: row.personId, birthDate: row.birthDate }, { ...base, candidatesRoster: stored, rosterListed: new Set() });
    return match.sign === "number" || match.sign === "nameDate" ? match.playerId : null;
  });
  const reliable = first.map((id) => (pickedOnce(first, id) ? id : null));
  const taken = new Set(reliable.filter((id): id is number => id !== null));
  const second = rows.map((row, index) => {
    if (reliable[index] !== null) return null;
    const others = rows.flatMap((other, at): CandidateRosterRow[] => {
      if (at === index) return [];
      return reliable[at] !== null
        ? [{ kind: "player" as const, playerId: reliable[at]! }]
        : [{ kind: "pending" as const, sourceId, sequence: other.sequence, name: other.name, birthDate: other.birthDate }];
    });
    const candidatesRoster = [...stored, ...others];
    // The row itself is on the page: when the page was read whole, any one player of the entry may be it.
    const rosterListed = new Set(complete ? candidatesRoster.flatMap((candidate) => (candidate.kind === "player" ? [candidate.playerId] : [])) : []);
    const match = matchSourcePlayer({ name: row.name, personId: row.personId, birthDate: row.birthDate }, {
      ...base, takenIds: taken, candidatesRoster, rosterListed,
    });
    return match.sign === "roster" ? match.playerId : null;
  });
  return rows.map((row, index) => ({
    sourceId, row, playerId: reliable[index] ?? (pickedOnce(second, second[index]) ? second[index] : null),
  }));
}

export function planRoster(
  entryId: number, sourceId: number, sourceType: SourceType, runRows: readonly RunRosterRow[], complete: boolean,
  snapshot: Pick<SyncSnapshot, "players" | "entryRosters">,
): RosterDecision {
  const storedRows = snapshot.entryRosters.get(entryId) ?? [];
  const writes: RosterWrite[] = [];
  const proposals: ProposalDraft[] = [];
  const basis: RosterDecision["basis"] = [];
  const players = new Map(snapshot.players.map((player) => [player.id, player]));
  const ordered = [...runRows].sort((a, b) => a.row.sequence - b.row.sequence);

  for (const { row, playerId } of ordered) {
    if (playerId === null) {
      const candidates = matchSourcePlayer({ name: row.name, personId: row.personId, birthDate: row.birthDate }, {
        sourceType, players: snapshot.players, candidatesRoster: [], rosterListed: new Set(), takenIds: new Set(),
      }).candidates.map((candidate) => ({ id: candidate.id, name: candidate.name, birthdate: candidate.birthdate }));
      proposals.push(draft("unknown_person", {
        sourceId, gameId: null, subjectKey: whoEntryKey(entryId, row), before: null, after: { content: row, candidates },
      }));
      continue;
    }
    const player = players.get(playerId);
    if (row.personId !== null && player && !player.externalIds.some((id) => id.sourceType === sourceType && id.value === row.personId)) {
      writes.push({ kind: "playerAlias", playerId, sourceType, value: row.personId });
    }
    const stored = storedRows.find((candidate) => candidate.playerId === playerId);
    if (!stored) {
      writes.push({ kind: "rosterAdd", playerId, position: row.position });
      continue;
    }
    if (row.position === null || row.position === stored.position) continue;
    basis.push({ rowId: stored.id, values: { number: stored.number, position: stored.position }, lastAuditId: stored.lastAuditId });
    if (stored.manualFields.includes("position")) {
      proposals.push(draft("manual_differs", {
        sourceId, gameId: null, subjectKey: entryRosterKey(stored.id, "position"), before: stored.position, after: row.position,
      }));
    } else writes.push({ kind: "rosterUpdate", rowId: stored.id, position: row.position });
  }

  if (complete) {
    const readIds = new Set(runRows.map((run) => run.row.personId).filter((id): id is string => id !== null));
    for (const stored of storedRows) {
      const numbers = players.get(stored.playerId)?.externalIds.filter((id) => id.sourceType === sourceType).map((id) => id.value) ?? [];
      if (numbers.length === 0 || numbers.some((number) => readIds.has(number))) continue;
      proposals.push(draft("roster_missing", {
        sourceId, gameId: null, subjectKey: whoEntryKey(entryId, { personId: numbers.sort()[0], name: "", birthDate: null, sequence: 0 }),
        before: { rowId: stored.id, playerId: stored.playerId }, after: null,
      }));
    }
  }
  return { entryId, sourceId, basis, writes, proposals };
}
