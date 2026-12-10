// What the sync screens show for the open proposals and questions: one card per question, with the inputs its kind
// allows. Pure (types only from the server modules), so the browser and the tests share it. The cards are built from
// the stored proposals and the lookups the loader read; nothing here reads the database.
//
// Grouping: a proposal belongs to one connection, but several connections may ask the same thing (two connections see
// the same unknown opponent or the same game). Open proposals with the same kind and key are one card; the answer goes
// to the lowest id, the others close with the next whole read. Disagreeing values of one field (`sources_disagree`) are
// one card as well, whose members are the choices.
import type { AnswerDraft } from "@/lib/admin-sync/drafts";
import type { ProposalView } from "@/lib/sync/proposals/answer";
import type { ProposalKind } from "@/lib/sync/types";

/** Kinds shown on «Pārbaude» (questions about who or what something is) and on «Ieteikumi» (changes to apply). */
export const QUESTION_KINDS: readonly ProposalKind[] = [
  "unknown_person", "side_unknown", "unknown_opponent", "looks_like_us", "id_conflict", "unknown_venue", "our_team_unknown",
  "same_game", "no_time", "no_venue", "new_game_variant", "same_time", "roster_missing", "reread",
];
export const SUGGESTION_KINDS: readonly ProposalKind[] = ["manual_differs", "late_change", "sources_disagree", "protocol_changed", "game_missing", "logo_manual"];

export const KIND_TITLES: Readonly<Record<ProposalKind, string>> = {
  manual_differs: "Avots atšķiras no jūsu labojuma",
  late_change: "Avots mainīja jau aizpildītu vērtību",
  sources_disagree: "Avoti nesaskan",
  protocol_changed: "Protokols avotā mainījies",
  game_missing: "Spēle pazudusi no avota",
  unknown_opponent: "Kas tā ir? Nezināms pretinieks",
  looks_like_us: "Izskatās pēc mūsu pieteikuma",
  id_conflict: "Nosaukums un numurs norāda uz dažādiem ierakstiem",
  unknown_venue: "Kur tas ir? Nezināma vieta",
  our_team_unknown: "Kura komanda ir mūsu?",
  unknown_person: "Kas tas ir?",
  side_unknown: "Par kuru pusi?",
  roster_missing: "Spēlētājs pazudis no avota sastāva",
  same_game: "Tā ir šī spēle?",
  no_time: "Spēlei nav laika",
  no_venue: "Spēlei nav vietas",
  new_game_variant: "Kurš variants?",
  same_time: "Divas spēles vienā laikā",
  logo_manual: "Jauns pretinieka logo",
  reread: "Jāpārlasa",
};

/** The kinds the admin can only turn down: nothing to apply. */
const REJECT_ONLY: ReadonlySet<ProposalKind> = new Set(["same_time", "roster_missing", "reread"]);
/** The kinds whose "apply" is a plain click, without a choice. */
const PLAIN_APPLY: ReadonlySet<ProposalKind> = new Set(["manual_differs", "late_change", "protocol_changed", "logo_manual"]);

export type Option = { id: number; name: string };
export type PersonOption = { id: number; name: string; birthdate: string | null; marks: string[] };
export type PickMember = { proposalId: number; version: string; connection: string; valueText: string };
export type GameOption = { gameId: number; label: string };
export type VariantOption = { sourceId: number; text: string };

/** The inputs of one card; each type is answered by the draft kinds named beside it (drafts.ts). */
export type CardInput =
  /** Plain apply, no choice. */
  | { type: "plain" }
  | { type: "rejectOnly" }
  /** `player` / `newPlayer`, or `staff` / `newStaff` when `staff`. */
  | { type: "person"; staff: boolean; name: string; birthdate: string | null; candidates: PersonOption[] }
  /** `side`; `home` / `away` hold our players of that side, null when the side is not ours. */
  | { type: "side"; home: Option[] | null; away: Option[] | null }
  /** `opponent` / `newOpponent` / `entry` (one of the championship's entries: "it is ours"). */
  | { type: "opponent"; sportId: number; championshipId: number }
  /**
   * `entry` only: the entry the number names. `opponentId`: the opponent the name names, when it is one; its games
   * already played as that opponent move to the entry with "Tā ir mūsu komanda" on its card (the link of the card).
   */
  | { type: "entryByNumber"; entryId: number | null; opponentId: number | null; championshipId: number }
  /** `venue` / `newVenue`. */
  | { type: "venue" }
  /** `team`. */
  | { type: "team"; teams: { externalId: string; name: string }[] }
  /** `sameGame` / `newGame`. */
  | { type: "sameGame"; candidates: GameOption[] }
  /** `newGame` with a typed time. */
  | { type: "time" }
  /** `newGame` with a chosen venue. */
  | { type: "newGameVenue" }
  /** `newGame` with a chosen connection's variant. */
  | { type: "variant"; variants: VariantOption[] }
  /** `cancelGame` / `unlinkGame`. */
  | { type: "missing" }
  /** One of several connections' values: applies that member's proposal. */
  | { type: "pick"; members: PickMember[] };

export type ProposalCard = {
  /** Kind and key: stable between renders and the same for duplicates. */
  key: string;
  kind: ProposalKind;
  title: string;
  message: string;
  /** The proposal the answer goes to (the lowest id among the duplicates). */
  proposalId: number;
  version: string;
  /** Connections that ask the same (the first is the proposal's own). */
  connections: string[];
  gameId: number | null;
  gameLabel: string | null;
  /** The text of the difference: "was" and "becomes"; null when the card has nothing to compare. */
  was: string | null;
  becomes: string | null;
  input: CardInput;
  /** The same question of other (enabled) connections, each with the version the admin sees: one rejection rejects them all. */
  duplicates: { proposalId: number; version: string }[];
};

/** Everything the loader read besides the proposals themselves. */
export type CardLookups = {
  connectionNames: Readonly<Record<number, string>>;
  connectionInfo: Readonly<Record<number, { sportId: number; championshipId: number; enabled?: boolean }>>;
  gameLabels: Readonly<Record<number, string>>;
  venueNames: Readonly<Record<number, string>>;
  /** Candidates of "Kas tas ir?" by proposal id, current at the time of showing. */
  personCandidates: Readonly<Record<number, PersonOption[]>>;
  /** Our players of a game's sides, by game id (only the sides that are ours). */
  sidePlayers: Readonly<Record<number, { home: Option[] | null; away: Option[] | null }>>;
  /**
   * Which of the people the questions were asked with still exist (a player merged away or deleted does not). A
   * candidate missing here is not offered: the answer would be refused. Left out: every candidate is offered.
   */
  existingPeople?: { players: readonly number[]; staff: readonly number[] };
};

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const asRecord = (value: unknown): Record<string, unknown> => (isRecord(value) ? value : {});
const asList = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const asText = (value: unknown): string => (typeof value === "string" ? value : "");
const asNumber = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);

const EMPTY_VALUE = "—";

function scalarText(value: unknown): string {
  if (value === null || value === undefined || value === "") return EMPTY_VALUE;
  if (typeof value === "boolean") return value ? "jā" : "nē";
  return String(value);
}

/** "2:1" for a score, the text itself for the rest. */
function plainValueText(value: unknown): string {
  if (isRecord(value) && typeof value.home === "number" && typeof value.away === "number") return `${value.home}:${value.away}`;
  if (isRecord(value)) return Object.entries(value).map(([key, entry]) => `${key}: ${scalarText(entry)}`).join(", ");
  return scalarText(value);
}

const PROTOCOL_PARTS: readonly { key: string; label: string }[] = [
  { key: "events", label: "notikumi" }, { key: "lineups", label: "sastāvs" }, { key: "staff", label: "vadība" }, { key: "referees", label: "tiesneši" },
];

/** "notikumi 4, sastāvs 12, …" of a protocol's rows. */
export function protocolSummary(rows: unknown): string {
  if (!isRecord(rows)) return EMPTY_VALUE;
  return PROTOCOL_PARTS.map(({ key, label }) => `${label} ${asList(rows[key]).length}`).join(", ");
}

/** The field a proposal key names: `game:12|startTime` → "startTime"; null for keys of other shapes. */
export function fieldOf(subjectKey: string): string | null {
  return /^game:\d+\|(.+)$/.exec(subjectKey)?.[1] ?? /^entryroster:\d+\|(.+)$/.exec(subjectKey)?.[1] ?? null;
}

/** One side of a difference as text: a venue by its name, a protocol by its counts, anything else as it is. */
export function valueText(field: string | null, value: unknown, venueNames: CardLookups["venueNames"]): string {
  if (field === "protocol") return protocolSummary(isRecord(value) && "rows" in value ? value.rows : value);
  if (field === "venueId" && typeof value === "number") return venueNames[value] ?? `vieta ${value}`;
  return plainValueText(value);
}

function observationsOf(view: ProposalView): Record<string, unknown>[] {
  return asList(asRecord(view.after).observations).filter(isRecord);
}

function observationText(observation: Record<string, unknown>, venueNames: CardLookups["venueNames"]): string {
  const venueId = asNumber(observation.venueId);
  const venue = venueId === null ? asText(observation.venueText) || EMPTY_VALUE : venueNames[venueId] ?? asText(observation.venueText);
  return `${asText(observation.date)} ${asText(observation.time) || "--:--"}, ${asText(observation.home)} – ${asText(observation.away)}, ${venue}`;
}

function personInput(view: ProposalView, lookups: CardLookups): CardInput {
  const after = asRecord(view.after);
  const content = asRecord(after.content);
  const deferred = asRecord(after.deferred);
  const staff = content.rowKind === "staff" || deferred.rowKind === "staff";
  const own: PersonOption[] = asList(after.candidates).filter(isRecord).flatMap((candidate): PersonOption[] => {
    const id = asNumber(candidate.id);
    return id === null ? [] : [{ id, name: asText(candidate.name), birthdate: typeof candidate.birthdate === "string" ? candidate.birthdate : null, marks: [] }];
  });
  // What the database says now comes first; what the question was asked with only adds the ones no longer found by
  // name, as long as they still exist.
  const current = staff ? [] : lookups.personCandidates[view.id] ?? [];
  const known = new Set(current.map((candidate) => candidate.id));
  const existing = lookups.existingPeople && new Set(staff ? lookups.existingPeople.staff : lookups.existingPeople.players);
  const candidates = [...current, ...own.filter((candidate) => !known.has(candidate.id) && (existing === undefined || existing.has(candidate.id)))];
  const rowName = asText(content.name) || asText(asRecord(deferred.row).name);
  // The question carries the date for roster rows (`birthDate`); protocol rows have none.
  const birthdate = typeof content.birthDate === "string" ? content.birthDate : null;
  return { type: "person", staff, name: rowName, birthdate, candidates };
}

function sideRefEntryId(value: unknown): number | null {
  const ref = asRecord(value);
  return ref.kind === "entry" ? asNumber(ref.entryId) : null;
}

function sideRefOpponentId(value: unknown): number | null {
  const ref = asRecord(value);
  return ref.kind === "opponent" ? asNumber(ref.opponentId) : null;
}

/** The inputs and the texts of one proposal (its group's representative). */
function inputOf(view: ProposalView, lookups: CardLookups, members: ProposalView[]): CardInput {
  const { kind } = view;
  if (REJECT_ONLY.has(kind)) return { type: "rejectOnly" };
  if (PLAIN_APPLY.has(kind)) return { type: "plain" };
  const { sportId, championshipId } = lookups.connectionInfo[view.sourceId] ?? { sportId: 0, championshipId: 0 };
  const info = { sportId, championshipId };
  switch (kind) {
    case "sources_disagree":
      return {
        type: "pick",
        members: members.map((member) => ({
          proposalId: member.id, version: member.version, connection: lookups.connectionNames[member.sourceId] ?? `avots ${member.sourceId}`,
          valueText: valueText(fieldOf(member.subjectKey), asRecord(member.after).value, lookups.venueNames),
        })),
      };
    case "game_missing": return { type: "missing" };
    case "unknown_opponent": case "looks_like_us": return { type: "opponent", ...info };
    case "id_conflict": {
      const { byNumber, byName } = asRecord(view.before);
      return { type: "entryByNumber", entryId: sideRefEntryId(byNumber), opponentId: sideRefOpponentId(byName), championshipId };
    }
    case "unknown_venue": return { type: "venue" };
    case "our_team_unknown": {
      const teams = asList(asRecord(view.after).teams).filter(isRecord).flatMap((team) => (typeof team.externalId === "string" ? [{ externalId: team.externalId, name: asText(team.name) }] : []));
      return { type: "team", teams };
    }
    case "unknown_person": return personInput(view, lookups);
    case "side_unknown": return { type: "side", ...(view.gameId === null ? { home: null, away: null } : lookups.sidePlayers[view.gameId] ?? { home: null, away: null }) };
    case "same_game": {
      const candidates = asList(asRecord(view.before).candidates).filter(isRecord).flatMap((candidate): GameOption[] => {
        const gameId = asNumber(candidate.gameId);
        return gameId === null ? [] : [{ gameId, label: lookups.gameLabels[gameId] ?? `spēle ${gameId}` }];
      });
      return { type: "sameGame", candidates };
    }
    case "no_time": return { type: "time" };
    case "no_venue": return { type: "newGameVenue" };
    case "new_game_variant":
      return { type: "variant", variants: observationsOf(view).flatMap((observation): VariantOption[] => {
        const sourceId = asNumber(observation.sourceId);
        return sourceId === null ? [] : [{ sourceId, text: `${lookups.connectionNames[sourceId] ?? `avots ${sourceId}`}: ${observationText(observation, lookups.venueNames)}` }];
      }) };
    default: return { type: "rejectOnly" };
  }
}

/** "was" and "becomes" of a card: the changed value, the observation of a new game, or the name asked about. */
function textsOf(view: ProposalView, lookups: CardLookups, members: ProposalView[]): { was: string | null; becomes: string | null } {
  const field = fieldOf(view.subjectKey);
  switch (view.kind) {
    case "manual_differs": case "late_change":
      return { was: valueText(field, view.before, lookups.venueNames), becomes: valueText(field, view.after, lookups.venueNames) };
    case "protocol_changed":
      return { was: protocolSummary(asRecord(view.before).rows), becomes: protocolSummary(asRecord(view.after).rows) };
    case "sources_disagree": return { was: valueText(field, view.before, lookups.venueNames), becomes: members.map((member) => valueText(field, asRecord(member.after).value, lookups.venueNames)).join(" / ") };
    case "logo_manual": return { was: scalarText(view.before), becomes: scalarText(view.after) };
    case "unknown_opponent": case "looks_like_us": case "id_conflict": case "unknown_venue":
      return { was: null, becomes: asText(asRecord(view.after).name) || null };
    case "same_game": case "no_time": case "no_venue": case "new_game_variant": case "same_time": {
      const observations = observationsOf(view);
      return { was: null, becomes: observations.map((observation) => observationText(observation, lookups.venueNames)).join(" | ") || null };
    }
    default: return { was: null, becomes: null };
  }
}

/**
 * Cards of the open proposals of the given kinds, oldest first. Same kind and key: one card (the lowest id answers);
 * a disagreement's members are its choices.
 */
export function buildCards(views: readonly ProposalView[], kinds: readonly ProposalKind[], lookups: CardLookups): ProposalCard[] {
  const wanted = new Set(kinds);
  const groups = new Map<string, ProposalView[]>();
  for (const view of [...views].sort((a, b) => a.id - b.id)) {
    if (view.status !== "open" || !wanted.has(view.kind)) continue;
    // A turned-off connection no longer speaks: its proposals are not shown, so a card is always answered through an
    // enabled connection (the answer to a disabled one is refused).
    if (lookups.connectionInfo[view.sourceId]?.enabled === false) continue;
    const key = `${view.kind}|${view.subjectKey}`;
    groups.set(key, [...(groups.get(key) ?? []), view]);
  }
  return [...groups.entries()].map(([key, members]): ProposalCard => {
    const view = members[0];
    const names = members.map((member) => lookups.connectionNames[member.sourceId] ?? `avots ${member.sourceId}`);
    return {
      key, kind: view.kind, title: KIND_TITLES[view.kind], message: view.message, proposalId: view.id, version: view.version,
      connections: [...new Set(names)], gameId: view.gameId, gameLabel: view.gameId === null ? null : lookups.gameLabels[view.gameId] ?? null,
      ...textsOf(view, lookups, members), input: inputOf(view, lookups, members), duplicates: members.slice(1).map((member) => ({ proposalId: member.id, version: member.version })),
    };
  });
}

/** Whether the card can be answered with "apply" at all (a reject-only card cannot). */
export function canApply(card: ProposalCard): boolean {
  return card.input.type !== "rejectOnly";
}

/** Whether a draft can be sent: ids chosen, texts and dates typed. The server checks them again. */
export function draftReady(draft: AnswerDraft | null): boolean {
  if (draft === null) return false;
  switch (draft.kind) {
    case "player": return draft.playerId > 0;
    case "staff": return draft.staffId > 0;
    case "opponent": return draft.opponentId > 0;
    case "entry": return draft.entryId > 0;
    case "venue": return draft.venueId > 0;
    case "newPlayer": return draft.name.trim() !== "" && draft.birthdate.trim() !== "";
    case "newStaff": return draft.name.trim() !== "";
    case "side": return draft.side !== null;
    case "team": return draft.externalId !== "";
    case "sameGame": return draft.gameId > 0;
    case "newGame": return true;
    default: return true;
  }
}

/** The card's answer is complete: plain cards need none, a disagreement needs a member picked. */
export function cardReady(card: ProposalCard, draft: AnswerDraft | null, pick: number | null): boolean {
  switch (card.input.type) {
    case "rejectOnly": return false;
    case "plain": return true;
    case "pick": return pick !== null;
    case "time": return draft?.kind === "newGame" && (draft.time ?? "").trim() !== "";
    case "newGameVenue": return draft?.kind === "newGame" && (draft.venueId ?? 0) > 0;
    case "variant": return draft?.kind === "newGame" && draft.sourceId !== undefined;
    default: return draftReady(draft);
  }
}
