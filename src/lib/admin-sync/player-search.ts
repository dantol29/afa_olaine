// The search behind «cits spēlētājs…» of a "who is it?" question: the source may spell a name unlike our card, so the
// admin can pick any player. Nothing is chosen by likeness; it only orders what the admin reads. Pure.
import { nameWords } from "@/lib/player-import";

export type PickablePlayer = { id: number; name: string; birthdate: string | null };

export const PLAYER_SEARCH_LIMIT = 8;

const fold = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("lv");
const wordsOf = (name: string) => nameWords(name).map(fold);

/** One letter added, dropped or changed at most: «Kirils» and «Kirills». */
function nearlySame(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let start = 0;
  while (start < a.length && a[start] === b[start]) start += 1;
  const skipA = a.length >= b.length ? 1 : 0;
  const skipB = b.length >= a.length ? 1 : 0;
  return a === b || a.slice(start + skipA) === b.slice(start + skipB);
}

/** How many words of the source's name a player's name has, counting a one-letter slip. */
const likeness = (rowWords: readonly string[], player: PickablePlayer) => {
  const own = wordsOf(player.name);
  return rowWords.filter((word) => own.some((candidate) => nearlySame(word, candidate))).length;
};

/** Players who may well be the person: every word of the source's name (two at least) is in theirs, a one-letter slip
 *  allowed. Such a person is not marked as new in bulk. */
export function lookalikes<Player extends PickablePlayer>(players: readonly Player[], rowName: string): Player[] {
  const rowWords = wordsOf(rowName);
  return rowWords.length < 2 ? [] : players.filter((player) => likeness(rowWords, player) === rowWords.length);
}

/** Nothing typed: the players whose name looks like the source's. Typed: every player holding all the typed words,
 *  ignoring diacritics. Either way the likest first, then by name. */
export function searchPlayers<Player extends PickablePlayer>(players: readonly Player[], rowName: string, query: string): Player[] {
  const rowWords = wordsOf(rowName);
  const typed = fold(query).split(/\s+/).filter(Boolean);
  return players
    .map((player) => ({ player, score: likeness(rowWords, player) }))
    .filter(({ player, score }) => (typed.length === 0 ? score > 0 : typed.every((word) => fold(player.name).includes(word))))
    .sort((a, b) => b.score - a.score || a.player.name.localeCompare(b.player.name, "lv"))
    .slice(0, PLAYER_SEARCH_LIMIT)
    .map(({ player }) => player);
}
