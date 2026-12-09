// "Kas tas ir?" for one row of typed or pasted text: which players on file the row may be. The preview picks a player
// by itself only on a reliable sign: the full name (or a remembered name variant) together with the exact birthdate,
// held by exactly one player whose date is not marked approximate. Everything else is a question for the admin: a
// namesake always is, a surname alone is, one name match without a date is (shown as a hint, never chosen), and a
// birth year alone is not a sign at all. Pure: the database reads are made by the caller.
import { foldForSearch } from "@/lib/admin-suggestions";
import type { PersonStatus } from "@/lib/club-labels";
import { nameKey, nameWords } from "@/lib/player-import";

/** Written into a player's admin note when the birthdate was typed without knowing it; such a date is no sign. */
export const APPROXIMATE_DATE_NOTE = "datums aptuvens";

/** A surname alone may fit many players; the question lists the first ones, the admin narrows by the full name. */
export const MAX_SURNAME_CANDIDATES = 10;

export function hasApproximateDate(adminNote: string | null): boolean {
  return adminNote !== null && foldForSearch(adminNote).includes(foldForSearch(APPROXIMATE_DATE_NOTE));
}

/** The admin note of a new player: the typed note plus the approximate-date marker when ticked. */
export function noteWithApproximateDate(note: string | null, approximateDate: boolean): string | null {
  if (!approximateDate || hasApproximateDate(note)) return note;
  return note ? `${note}; ${APPROXIMATE_DATE_NOTE}` : APPROXIMATE_DATE_NOTE;
}

/** A player on file as the matcher needs them. */
export type MatchablePlayer = {
  id: number;
  name: string;
  /** "YYYY-MM-DD". */
  birthdate: string;
  adminNote: string | null;
  status: PersonStatus;
  /** Name variants remembered for this player (player_aliases of kind 'name'). */
  nameVariants: string[];
};

/** One player a row may be, with what tells namesakes apart. */
export type PersonCandidate = {
  id: number;
  name: string;
  birthdate: string;
  adminNote: string | null;
  status: PersonStatus;
  approximateDate: boolean;
  /** Found by a remembered name variant, not by the name on the card. */
  byVariant: boolean;
  /** Holds a row (not marked "aizgājis") in the roster being filled. */
  inRoster: boolean;
};

export type PersonMatch = {
  candidates: PersonCandidate[];
  /** The player picked on a reliable sign; null — the row is a question. */
  autoPlayerId: number | null;
  /** The only fitting player, offered to the admin ("iespējams, tas ir viņš"); never saved without an answer. */
  suggestedId: number | null;
};

type MatchRow = { name: string; birthdate: string | null };

function toCandidate(player: MatchablePlayer, byVariant: boolean, rosterPlayerIds: ReadonlySet<number>): PersonCandidate {
  return {
    id: player.id,
    name: player.name,
    birthdate: player.birthdate,
    adminNote: player.adminNote,
    status: player.status,
    approximateDate: hasApproximateDate(player.adminNote),
    byVariant,
    inRoster: rosterPlayerIds.has(player.id),
  };
}

function byRosterThenName(a: PersonCandidate, b: PersonCandidate): number {
  return Number(b.inRoster) - Number(a.inRoster) || a.name.localeCompare(b.name, "lv") || a.birthdate.localeCompare(b.birthdate) || a.id - b.id;
}

/** Everyone the row's name may mean: the same name words in any order (card name or a variant), or, for a surname
 *  alone, everyone with that word in a name. */
export function findCandidates(row: MatchRow, players: readonly MatchablePlayer[], rosterPlayerIds: ReadonlySet<number>): PersonCandidate[] {
  const words = nameWords(row.name);
  if (words.length === 0) return [];
  const candidates: PersonCandidate[] = [];
  if (words.length === 1) {
    for (const player of players) {
      const onCard = nameWords(player.name).includes(words[0]);
      const inVariant = !onCard && player.nameVariants.some((variant) => nameWords(variant).includes(words[0]));
      if (onCard || inVariant) candidates.push(toCandidate(player, inVariant, rosterPlayerIds));
    }
    return candidates.sort(byRosterThenName).slice(0, MAX_SURNAME_CANDIDATES);
  }
  const key = nameKey(row.name);
  for (const player of players) {
    const onCard = nameKey(player.name) === key;
    const inVariant = !onCard && player.nameVariants.some((variant) => nameKey(variant) === key);
    if (onCard || inVariant) candidates.push(toCandidate(player, inVariant, rosterPlayerIds));
  }
  return candidates.sort(byRosterThenName);
}

/**
 * Who the row is. `takenIds` are players already picked for earlier rows of the same text: one person is not picked
 * for two rows by itself (two lines may be two namesakes, so the second is a question).
 */
export function matchPerson(
  row: MatchRow, players: readonly MatchablePlayer[], rosterPlayerIds: ReadonlySet<number>, takenIds: ReadonlySet<number>,
): PersonMatch {
  const candidates = findCandidates(row, players, rosterPlayerIds);
  const fullName = nameWords(row.name).length > 1;
  const sameDate = row.birthdate === null ? [] : candidates.filter((candidate) => candidate.birthdate === row.birthdate);
  const reliable = fullName && sameDate.length === 1 && !sameDate[0].approximateDate && !takenIds.has(sameDate[0].id);
  if (reliable) return { candidates, autoPlayerId: sameDate[0].id, suggestedId: null };

  const [only] = candidates;
  // A single candidate is offered only when nothing speaks against it: another birthdate in the row says it is
  // someone else, and an approximate date is no sign either way.
  const suggestible = candidates.length === 1 && !only.approximateDate && (row.birthdate === null || row.birthdate === only.birthdate);
  return { candidates, autoPlayerId: null, suggestedId: suggestible ? only.id : null };
}
