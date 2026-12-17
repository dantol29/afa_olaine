// Which existing opponents or venues a name of the source may already be: a shared word is enough, the admin decides.
import type { AnswerOptions } from "@/lib/admin-sync-data";
import type { ProposalCard } from "@/lib/admin-sync/cards";

/** Words half the names carry; sharing one says nothing. Written as they compare: lower case, no diacritics. */
const COMMON_WORDS: ReadonlySet<string> = new Set(["asv", "bjss", "nbjss", "stadions", "laukums", "halle", "sporta"]);
/** Shorter ones are legal forms and initials: FK, SK, FC, AC. */
const MIN_WORD = 3;

const wordsOf = (name: string): string[] =>
  name.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word.length >= MIN_WORD && !/^\d+$/.test(word) && !COMMON_WORDS.has(word));

export function similarByWord<Item extends { name: string }>(name: string, items: readonly Item[]): Item[] {
  const words = new Set(wordsOf(name));
  return items.filter((item) => wordsOf(item.name).some((word) => words.has(word)));
}

/** The records an opponent's or a venue's question may be about; none for every other question. */
export function similarRecords(card: ProposalCard, options: AnswerOptions): { id: number; name: string }[] {
  const { input } = card;
  if (card.becomes === null || (input.type !== "opponent" && input.type !== "venue")) return [];
  return similarByWord(card.becomes, input.type === "venue" ? options.venues : options.opponents[input.sportId] ?? []);
}
