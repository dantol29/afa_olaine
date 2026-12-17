// The rules of the question list on «Pārbaude»: which tab a question is in, what «Atzīmēt visus kā jaunus» ticks and
// what the «Saglabāt atbildes» window says. Pure, shared by the browser and the tests.
import { answerText } from "@/lib/admin-sync/answer-text";
import { lookalikes, type PickablePlayer } from "@/lib/admin-sync/player-search";
import { cardReady, type CardInput, type Option, type ProposalCard } from "@/lib/admin-sync/cards";
import type { AnswerDraft } from "@/lib/admin-sync/drafts";
import { formatIsoBirthdate } from "@/lib/birthdate";
import { STATUS_LABELS } from "@/lib/club-labels";
import { nameKey } from "@/lib/player-import";
import type { SeenQuestion } from "@/lib/sync/proposals/answer";
import type { ProposalKind } from "@/lib/sync/types";

export const QUESTION_TABS = [
  { key: "komanda", label: "Mūsu komanda" },
  { key: "pretinieki", label: "Pretinieki" },
  { key: "vietas", label: "Vietas" },
  { key: "cilveki", label: "Cilvēki" },
  { key: "speles", label: "Spēles" },
  { key: "citi", label: "Citi" },
] as const;

export type QuestionTabKey = (typeof QUESTION_TABS)[number]["key"];

/** Every kind has a place; the kinds of «Ieteikumi» are never listed here and fall to «Citi». */
const TAB_OF_KIND: Readonly<Record<ProposalKind, QuestionTabKey>> = {
  our_team_unknown: "komanda",
  unknown_opponent: "pretinieki", looks_like_us: "pretinieki", id_conflict: "pretinieki",
  unknown_venue: "vietas",
  unknown_person: "cilveki", roster_missing: "cilveki",
  same_game: "speles", no_time: "speles", no_venue: "speles", new_game_variant: "speles", same_time: "speles", side_unknown: "speles",
  reread: "citi",
  manual_differs: "citi", late_change: "citi", sources_disagree: "citi", protocol_changed: "citi", game_missing: "citi", logo_manual: "citi",
};

export const tabOf = (kind: ProposalKind): QuestionTabKey => TAB_OF_KIND[kind];

/** The tabs that hold a question, in their fixed order, with how many each holds. */
export function questionTabs(cards: readonly ProposalCard[]): { key: QuestionTabKey; label: string; count: number }[] {
  return QUESTION_TABS.map((tab) => ({ ...tab, count: cards.filter((card) => tabOf(card.kind) === tab.key).length }))
    .filter((tab) => tab.count > 0);
}

/** The word after 1, 21, 31…: a tab's name is a plural. */
const ONE_OF_TAB: Readonly<Record<QuestionTabKey, string>> = {
  komanda: "mūsu komanda", pretinieki: "pretinieks", vietas: "vieta", cilveki: "cilvēks", speles: "spēle", citi: "cits",
};

/** «9 pretinieki · 8 vietas · 22 cilvēki»: how many questions of each tab, in the tabs' order. */
export function questionCountsText(kinds: readonly ProposalKind[]): string {
  return QUESTION_TABS.map((tab) => ({ tab, count: kinds.filter((kind) => tabOf(kind) === tab.key).length }))
    .filter(({ count }) => count > 0)
    .map(({ tab, count }) => `${count} ${count % 10 === 1 && count % 100 !== 11 ? ONE_OF_TAB[tab.key] : tab.label.toLowerCase()}`)
    .join(" · ");
}

export type CheckSection = "jautajumi" | "pieslegumi" | "ielade" | "statistika";

/** The blocks of «Pārbaude» from the top: open questions are the work, so they lead while there are any. */
export function checkSections(openQuestions: number): CheckSection[] {
  return openQuestions > 0 ? ["jautajumi", "pieslegumi", "ielade", "statistika"] : ["pieslegumi", "jautajumi", "ielade", "statistika"];
}

export type PersonInputData = Extract<CardInput, { type: "person" }>;
type PersonCard = ProposalCard & { input: PersonInputData };
const isPersonCard = (card: ProposalCard): card is PersonCard => card.input.type === "person";

/** The answer «new person» as it starts: the source's name and date. */
export function newPersonDraft(input: PersonInputData): AnswerDraft {
  return input.staff
    ? { kind: "newStaff", name: input.name, status: input.newStatus }
    : { kind: "newPlayer", name: input.name, birthdate: input.birthdate === null ? "" : formatIsoBirthdate(input.birthdate), status: input.newStatus, approximateDate: false };
}

type DraftOf = (card: ProposalCard) => AnswerDraft | null;
const createsPerson = (draft: AnswerDraft | null) => draft?.kind === "newPlayer" || draft?.kind === "newStaff";

/** Players and staff are separate lists of the database, so a name is compared within one of them. */
const namesakeKey = (card: PersonCard) => `${card.input.staff ? "staff" : "player"}|${nameKey(card.input.name)}`;
/** Two questions of one name are surely two people only when both carry a birth date and the dates differ. */
const surelyDifferent = (a: PersonCard, b: PersonCard) =>
  a.input.birthdate !== null && b.input.birthdate !== null && a.input.birthdate !== b.input.birthdate;
const mayBeSame = (a: PersonCard, b: PersonCard) => a !== b && namesakeKey(a) === namesakeKey(b) && !surelyDifferent(a, b);

/**
 * Nothing in the database resembles the person and the source gives all a new record needs (a player needs the birth
 * date, which is never made up).
 */
function canBeNew(card: PersonCard): boolean {
  return card.input.candidates.length === 0 && card.input.name.trim() !== "" && (card.input.staff || card.input.birthdate !== null);
}

const lookalikesOf = (card: PersonCard, players: readonly PickablePlayer[]) =>
  card.input.staff ? [] : lookalikes(players, card.input.name);

/** A player's question about a name «Vadība» already has: often a coach the source lists among the players too. */
const runsTheClub = (card: PersonCard) => !card.input.staff && (card.inStaff?.length ?? 0) > 0;

/**
 * What «Atzīmēt visus kā jaunus» ticks: unanswered people with no similar record. Of questions that may be about one
 * person (a roster and a protocol, two rosters) only one is ticked — a row with a date first — so that nobody is
 * created twice; after saving, the others find the new record.
 */
export function newPeopleToMark(
  cards: readonly ProposalCard[], draftOf: DraftOf, players: readonly PickablePlayer[] = [],
): { card: ProposalCard; draft: AnswerDraft }[] {
  const people = cards.filter(isPersonCard);
  const taken = people.filter((card) => createsPerson(draftOf(card)));
  const marks: { card: ProposalCard; draft: AnswerDraft }[] = [];
  const datedFirst = [...people].sort((a, b) => Number(a.input.birthdate === null) - Number(b.input.birthdate === null));
  for (const card of datedFirst) {
    if (draftOf(card) !== null || !canBeNew(card) || taken.some((other) => mayBeSame(card, other))) continue;
    if (lookalikesOf(card, players).length > 0 || runsTheClub(card)) continue;
    taken.push(card);
    marks.push({ card, draft: newPersonDraft(card.input) });
  }
  return marks;
}

export const PERSON_NOTES = {
  markedTwice: "Šis vārds atzīmēts kā jauns divās rindās: tiks izveidoti divi ieraksti.",
  markedElsewhere: "Šis vārds jau atzīmēts citā rindā: izvēlēties varēs pēc saglabāšanas.",
  noDate: "Bez dzimšanas datuma: atzīmējiet pats un ierakstiet to.",
} as const;

/** «Līdzīgs jau ir: Name, date»: whom to check before creating a new record. */
export function similarNote(similar: readonly PickablePlayer[]): string {
  const names = similar.map((player) => [player.name, player.birthdate && formatIsoBirthdate(player.birthdate)].filter(Boolean).join(", "));
  return `Līdzīgs jau ir: ${names.join("; ")}. Ja tas ir viņš, izvēlieties «cits spēlētājs…».`;
}

/** The notes under people's rows, by proposal number: why a row was left out, or that a name would be created twice. */
export function personNotes(cards: readonly ProposalCard[], draftOf: DraftOf, players: readonly PickablePlayer[] = []): Map<number, string> {
  const people = cards.filter(isPersonCard);
  const marked = people.filter((card) => createsPerson(draftOf(card)));
  const notes = new Map<number, string>();
  for (const card of people) {
    const draft = draftOf(card);
    const elsewhere = marked.some((other) => mayBeSame(card, other));
    const similar = card.input.candidates.length === 0 && (draft === null || createsPerson(draft)) ? lookalikesOf(card, players) : [];
    if (similar.length > 0 && !elsewhere) {
      notes.set(card.proposalId, similarNote(similar));
    } else if (createsPerson(draft)) {
      if (elsewhere) notes.set(card.proposalId, PERSON_NOTES.markedTwice);
    } else if (draft === null && card.input.candidates.length === 0) {
      if (elsewhere) notes.set(card.proposalId, PERSON_NOTES.markedElsewhere);
      else if (!card.input.staff && card.input.birthdate === null) notes.set(card.proposalId, PERSON_NOTES.noDate);
    }
  }
  return notes;
}

/** Whom or what a question is about, in a few words. */
export function rowName(card: ProposalCard): string {
  return card.subject?.name ?? card.becomes ?? card.gameLabel ?? card.title;
}

type Names = { opponents: Record<number, Option[]>; entries: Record<number, Option[]>; venues: Option[] };

export type SaveSummary = {
  /** The answers «Saglabāt atbildes» sends. */
  items: { proposalId: number; version: string; draft: AnswerDraft | null; samePerson?: SeenQuestion[] }[];
  /** Records the answers create, then the other answers: a line each, with the proposal's number. */
  created: { proposalId: number; text: string }[];
  other: { proposalId: number; text: string }[];
  /** Questions begun and not finished (a date or a choice is missing): they stay open. */
  unfinished: number[];
};

/** What else one answer of a person's row answers: the other games, or the other rows of the same game. */
export function alsoText({ questions, games }: NonNullable<ProposalCard["samePerson"]>): string {
  if (games === 0) return `arī vēl ${questions.length} ${questions.length === 1 ? "ierakstā" : "ierakstos"}`;
  return `arī ${games} ${games % 10 === 1 && games % 100 !== 11 ? "spēlē" : "spēlēs"}`;
}

function createdText(card: ProposalCard, draft: AnswerDraft): string | null {
  const notes = card.inStaff && card.inStaff.length > 0 ? ` — ${card.inStaff.join("; ")}` : "";
  switch (draft.kind) {
    case "newPlayer":
      return `spēlētājs: ${draft.name}, dz. ${draft.birthdate}${draft.approximateDate ? " (aptuveni)" : ""}, ${STATUS_LABELS[draft.status]}${notes}`;
    case "newStaff": return `cilvēks (vadība): ${draft.name}, ${STATUS_LABELS[draft.status]}${notes}`;
    case "newOpponent": return `pretinieks: ${rowName(card)}`;
    case "newVenue": return `vieta: ${rowName(card)}`;
    default: return null;
  }
}

/** What «Saglabāt atbildes» sends and what its window lists. Cards applied or rejected without a choice stay out. */
export function saveSummary(cards: readonly ProposalCard[], draftOf: DraftOf, names: Names): SaveSummary {
  const summary: SaveSummary = { items: [], created: [], other: [], unfinished: [] };
  for (const card of cards) {
    const draft = draftOf(card);
    if (draft === null || card.input.type === "plain" || card.input.type === "pick" || card.input.type === "rejectOnly" || card.input.type === "oneGame") continue;
    const { proposalId, version } = card;
    if (!cardReady(card, draft, null)) {
      summary.unfinished.push(proposalId);
      continue;
    }
    summary.items.push({ proposalId, version, draft, ...(card.samePerson ? { samePerson: card.samePerson.questions } : {}) });
    const created = createdText(card, draft);
    const also = card.samePerson ? `, ${alsoText(card.samePerson)}` : "";
    if (created !== null) summary.created.push({ proposalId, text: `${created}${also} (№ ${proposalId})` });
    else summary.other.push({ proposalId, text: `${rowName(card)} → ${answerText(card, draft, names)}${also} (№ ${proposalId})` });
  }
  return summary;
}
