// What the sync screens show for the open proposals and questions: one card per question, with the inputs its kind
// allows. Pure (types only from the server modules), so the browser and the tests share it. The cards are built from
// the stored proposals and the lookups the loader read; nothing here reads the database.
//
// Grouping: a proposal belongs to one connection, but several connections may ask the same thing (two connections see
// the same unknown opponent or the same game). Open proposals with the same kind and key are one card; the answer goes
// to the lowest id, the others close with the next whole read. A game gone from the source stays one card per connection. Disagreeing values of one field (`sources_disagree`) are
// one card as well, whose members are the choices, and so are the questions of one connection about one person
// (sync/proposals/same-person.ts).
import { type AnswerDraft, DEFAULT_NEW_PERSON_STATUS, OWN_ROSTER_NEW_STATUS } from "@/lib/admin-sync/drafts";
import { diffProtocols, type ProtocolDiff } from "@/lib/admin-sync/protocol-diff";
import { formatRunTime } from "@/lib/admin-sync/run-format";
import type { PersonStatus } from "@/lib/club-labels";
import { formatIsoBirthdate } from "@/lib/birthdate";
import { formatFullDate } from "@/lib/date-display";
import { EVENT_KIND_LABELS } from "@/lib/protocol-form";
import { sourceTypeLabel } from "@/lib/source-types";
import { samePersonGroups } from "@/lib/sync/proposals/same-person";
import { GAME_FIELD_LABELS } from "@/lib/sync/field-labels";
import type { ProposalView, SeenQuestion } from "@/lib/sync/proposals/answer";
import type { GameField, ProposalKind } from "@/lib/sync/types";

/** The start of a question key about a row of an entry's roster (sync/keys.ts whoEntryKey, which only the server has). */
const WHO_ENTRY_PREFIX = "who:entry:";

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
const REJECT_ONLY: ReadonlySet<ProposalKind> = new Set(["roster_missing", "reread"]);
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
  /** Plain apply, no choice: identical rows of a list are one game. */
  | { type: "oneGame" }
  /** `player` / `newPlayer`, or `staff` / `newStaff` when `staff`. */
  | { type: "person"; staff: boolean; name: string; birthdate: string | null; candidates: PersonOption[]; newStatus: PersonStatus }
  /**
   * `side`: the side the event counts for; `home` / `away` hold the players to choose from when it is picked (our
   * entry's of the side its author plays for), null when that side is not ours. An own goal's author plays for the other.
   */
  | { type: "side"; home: Option[] | null; away: Option[] | null; ownGoal?: true }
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
  /** `newGame` with a typed time, and a chosen venue when the source gives none either. */
  | { type: "time"; needsVenue: boolean }
  /** `newGame` with a chosen venue. */
  | { type: "newGameVenue" }
  /** `newGame` with a chosen connection's variant. */
  | { type: "variant"; variants: VariantOption[] }
  /** `cancelGame` / `unlinkGame`: the link removed is the one to `connection`. */
  | { type: "missing"; connection: string }
  /** One of several connections' values: applies that member's proposal. */
  | { type: "pick"; members: PickMember[] };

/** Whom or what a card asks about, as the source gives it. */
export type CardSubject = { name: string | null; facts: string[] };

/** A member of «Vadība» with the name a question asks about; `roles` as "role (team)". */
export type StaffNamesake = { id: number; name: string; birthdate: string | null; roles: string[] };

/** What a subject needs from the database: names behind ids. */
export type SubjectLookups = {
  playerNames?: Readonly<Record<number, string>>;
  /** Player names of entry roster rows, by row id. */
  rosterRowNames?: Readonly<Record<number, string>>;
  /** Staff named by the rows of a protocol replacement. */
  staffNames?: Readonly<Record<number, string>>;
  /** Both teams of a game by name, by game id. */
  gameSides?: Readonly<Record<number, { home: string; away: string }>>;
};

/** One game in whose protocol a person is named: what the protocol says there and the game's page on the source. */
export type PersonAppearance = { gameId: number; label: string; facts: string; page?: { url: string; label: string } };

/** One protocol a card offers against the stored one. */
export type ProtocolMember = { proposalId: number; connection: string; diff: ProtocolDiff };

export type ProposalCard = {
  /** Kind and key: stable between renders and the same for duplicates. */
  key: string;
  kind: ProposalKind;
  title: string;
  /** The question's own text; null when it only repeats the title. */
  message: string | null;
  subject: CardSubject | null;
  /** For a person: the list of the source the name was read from. */
  origin?: string;
  /** For a person: who in «Vadība» has this name already. Information only. */
  inStaff?: string[];
  /** The proposal the answer goes to (the lowest id among the duplicates). */
  proposalId: number;
  version: string;
  /** Connections that ask the same (the first is the proposal's own). */
  connections: string[];
  gameId: number | null;
  gameLabel: string | null;
  /** The team, championship and season of the connection that asks: which of the club's competitions this is. */
  context?: string;
  /** The game on the source's site (for a person, the list of players), where the answer can be checked. */
  sourcePage?: { url: string; label: string };
  /** The text of the difference: "was" and "becomes"; null when the card has nothing to compare. */
  was: string | null;
  becomes: string | null;
  /** For a replacement of the whole protocol: what differs, one member per protocol offered. */
  protocol?: { members: ProtocolMember[] };
  /** When the source last said the same, the latest of the connections that ask. */
  seen?: string;
  input: CardInput;
  /**
   * For a question a new game waits for: the games that will not be created when it is rejected, for the «Noraidīt»
   * window. Null — the question stops no game; `games` null — the stored question does not say which.
   */
  notCreated: { games: string[] | null } | null;
  /** For a person asked about in several places: the other questions, which this card's answer answers too. */
  samePerson?: { questions: SeenQuestion[]; games: number; appearances: PersonAppearance[] };
  /** The same question of other (enabled) connections, each with the version the admin sees: one rejection rejects them all. */
  duplicates: { proposalId: number; version: string }[];
};

/** Everything the loader read besides the proposals themselves. */
export type CardLookups = SubjectLookups & {
  connectionNames: Readonly<Record<number, string>>;
  connectionInfo: Readonly<Record<number, { sportId: number; championshipId: number; enabled?: boolean; type?: string; teamUrl?: string }>>;
  /** "U15 · U-15 Meistarības B grupa · 2025" by connection: the competition a question belongs to. */
  connectionContext?: Readonly<Record<number, string>>;
  gameLabels: Readonly<Record<number, string>>;
  venueNames: Readonly<Record<number, string>>;
  /** Candidates of "Kas tas ir?" by proposal id, current at the time of showing. */
  personCandidates: Readonly<Record<number, PersonOption[]>>;
  /**
   * When each proposal was last confirmed by a run, by proposal id. Kept apart from the proposal itself: it moves with
   * every run, so it must take no part in the version or in what a rejection remembers.
   */
  lastSeenAt?: Readonly<Record<number, number>>;
  /** Staff with the name of a person question, by proposal id, current at the time of showing. */
  staffNamesakes?: Readonly<Record<number, StaffNamesake[]>>;
  /** Questions of a protocol card that accepting it leaves out (rejected before), by proposal id. */
  turnedDown?: Readonly<Record<number, number>>;
  /** The pages of a game on the sources' sites, by game id. */
  gamePages?: Readonly<Record<number, { sourceId: number; type: string; url: string }[]>>;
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
const GAME_STATUS_WORDS: Record<string, string> = { normal: "normāla", cancelled: "atcelta", technical: "tehniskais rezultāts", postponed: "pārcelta" };
export function valueText(field: string | null, value: unknown, venueNames: CardLookups["venueNames"]): string {
  if (field === "protocol") return protocolSummary(isRecord(value) && "rows" in value ? value.rows : value);
  if (field === "venueId" && typeof value === "number") return venueNames[value] ?? `vieta ${value}`;
  if (field === "status" && typeof value === "string") return GAME_STATUS_WORDS[value] ?? value;
  return plainValueText(value);
}

function observationsOf(view: ProposalView): Record<string, unknown>[] {
  return asList(asRecord(view.after).observations).filter(isRecord);
}

/** "date time, home – away"; a source may not know the time yet, and then nothing stands for it. */
const gameText = (game: Record<string, unknown>) =>
  `${[formatFullDate(asText(game.date)), asText(game.time)].filter(Boolean).join(" ")}, ${asText(game.home)} – ${asText(game.away)}`;

function observationText(observation: Record<string, unknown>, venueNames: CardLookups["venueNames"]): string {
  const venueId = asNumber(observation.venueId);
  const venue = (venueId === null ? undefined : venueNames[venueId]) ?? asText(observation.venueText);
  return [gameText(observation), venue].filter(Boolean).join(", ");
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
  const current: PersonOption[] = staff
    ? (lookups.staffNamesakes?.[view.id] ?? []).map(({ id, name, birthdate, roles }) => ({ id, name, birthdate, marks: roles }))
    : lookups.personCandidates[view.id] ?? [];
  const known = new Set(current.map((candidate) => candidate.id));
  const existing = lookups.existingPeople && new Set(staff ? lookups.existingPeople.staff : lookups.existingPeople.players);
  const candidates = [...current, ...own.filter((candidate) => !known.has(candidate.id) && (existing === undefined || existing.has(candidate.id)))];
  const rowName = asText(content.name) || asText(asRecord(deferred.row).name);
  // The question carries the date for roster rows (`birthDate`); protocol rows have none.
  const birthdate = typeof content.birthDate === "string" ? content.birthDate : null;
  // Only the question of our entry's roster (`who:entry:…`) is surely about our own player; a protocol's is not.
  const newStatus = !staff && view.subjectKey.startsWith(WHO_ENTRY_PREFIX) ? OWN_ROSTER_NEW_STATUS : DEFAULT_NEW_PERSON_STATUS;
  return { type: "person", staff, name: rowName, birthdate, candidates, newStatus };
}

/**
 * What a card says of the other questions about its person, and its input with whatever any of them resembles: a person
 * somebody may already be is never taken for surely new.
 */
function samePersonDetails(view: ProposalView, input: CardInput, others: readonly ProposalView[], lookups: CardLookups): Pick<ProposalCard, "input" | "samePerson"> {
  if (input.type !== "person" || others.length === 0) return { input };
  const candidates = new Map(input.candidates.map((candidate) => [candidate.id, candidate]));
  for (const other of others) {
    const theirs = personInput(other, lookups);
    if (theirs.type === "person") for (const candidate of theirs.candidates) if (!candidates.has(candidate.id)) candidates.set(candidate.id, candidate);
  }
  const games = new Set(others.flatMap((other) => (other.gameId === null || other.gameId === view.gameId ? [] : [other.gameId])));
  const questions = others.map((other) => ({ proposalId: other.id, version: other.version }));
  return { input: { ...input, candidates: [...candidates.values()] }, samePerson: { questions, games: games.size, appearances: appearancesOf([view, ...others], lookups) } };
}

/** The person's games by date, the rows of one game joined; a question of a roster names no game. */
function appearancesOf(views: readonly ProposalView[], lookups: CardLookups): PersonAppearance[] {
  const byGame = new Map<number, { view: ProposalView; facts: string[] }>();
  for (const view of views) {
    if (view.gameId === null) continue;
    const game = byGame.get(view.gameId) ?? { view, facts: [] };
    const facts = personFacts(asRecord(view.after), undefined).filter((fact) => !SIDE_SET.has(fact) && fact !== NO_PROTOCOL_DATE).join(" · ");
    if (!game.facts.includes(facts)) game.facts.push(facts);
    byGame.set(view.gameId, game);
  }
  // A label is "dd.mm.yyyy time, home – away": the date sorts as year, month, day.
  const order = (label: string) => `${label.slice(6, 10)}${label.slice(3, 5)}${label.slice(0, 2)}${label.slice(10)}`;
  return [...byGame].map(([gameId, { view, facts }]) => ({
    gameId, label: (lookups.gameLabels[gameId] ?? `spēle ${gameId}`).replace(", ", " · "), facts: facts.join("; "), page: sourcePageOf(view, lookups),
  })).sort((a, b) => order(a.label).localeCompare(order(b.label)));
}

const SIDE_TEXTS: Readonly<Record<string, string>> = { home: "mājinieku pusē", away: "viesu pusē" };
const SIDE_SET: ReadonlySet<string> = new Set(Object.values(SIDE_TEXTS));
const NO_PROTOCOL_DATE = "dzimšanas datuma protokolā nav";

function minuteText(content: Record<string, unknown>): string | null {
  const minute = asNumber(content.minute);
  if (minute === null) return null;
  const added = asNumber(content.addedMinutes);
  return `${minute}${added ? `+${added}` : ""}. minūtē`;
}

/** Where a person's name was read: our entry's list of players on the source, or a game's protocol. */
function originOf(view: ProposalView, lookups: CardLookups): string {
  const type = lookups.connectionInfo[view.sourceId]?.type;
  const source = type === undefined ? "avota" : sourceTypeLabel(type);
  return view.subjectKey.startsWith(WHO_ENTRY_PREFIX) ? `No ${source} komandas spēlētāju saraksta` : `No ${source} spēles protokola`;
}

function staffNotes(view: ProposalView, lookups: CardLookups): string[] {
  // The date of the row, where the source gives one (rosters).
  const birthdate = asText(asRecord(asRecord(view.after).content).birthDate);
  return (lookups.staffNamesakes?.[view.id] ?? []).map((person) => {
    const roles = person.roles.join(", ") || "amats nav norādīts";
    const differs = birthdate !== "" && person.birthdate !== null && person.birthdate !== birthdate;
    return `Vadībā jau ir: ${person.name} — ${roles}${differs ? ` (cits dzimšanas datums: ${formatIsoBirthdate(person.birthdate as string)})` : ""}`;
  });
}

/** The page the name was read from: the game's, of the asking connection or of another one that has it; for a name
 *  from the list of players, the team's. */
function sourcePageOf(view: ProposalView, lookups: CardLookups): ProposalCard["sourcePage"] {
  if (view.subjectKey.startsWith(WHO_ENTRY_PREFIX)) {
    const { teamUrl, type } = lookups.connectionInfo[view.sourceId] ?? {};
    return teamUrl && type ? { url: teamUrl, label: sourceTypeLabel(type) } : undefined;
  }
  const pages = view.gameId === null ? [] : lookups.gamePages?.[view.gameId] ?? [];
  const page = pages.find((candidate) => candidate.sourceId === view.sourceId) ?? pages[0];
  return page && { url: page.url, label: sourceTypeLabel(page.type) };
}

/**
 * The game on the source's site for a card that is not about a person: the stored game's page, or, for a game that does
 * not exist yet, the page the source's own row carried.
 */
const isWebAddress = (value: string) => /^https?:\/\//.test(value);

function gamePageOf(members: readonly ProposalView[], lookups: CardLookups): ProposalCard["sourcePage"] {
  const view = members[0];
  if (view.gameId !== null) {
    const pages = (lookups.gamePages?.[view.gameId] ?? []).filter((candidate) => isWebAddress(candidate.url));
    const page = pages.find((candidate) => candidate.sourceId === view.sourceId) ?? pages[0];
    if (page) return { url: page.url, label: sourceTypeLabel(page.type) };
  }
  // Each member names its own source's page, so a link is labelled by the connection that gave it.
  for (const member of members) {
    const type = lookups.connectionInfo[member.sourceId]?.type;
    if (type === undefined) continue;
    const url = [...observationsOf(member), ...asList(asRecord(member.before).games).filter(isRecord)]
      .map((row) => asText(row.protocolUrl)).find(isWebAddress);
    if (url) return { url, label: sourceTypeLabel(type) };
  }
  return undefined;
}

/** The competitions of every connection that asks the card (one, usually), so a shared question does not look like one team's. */
function contextOf(members: readonly ProposalView[], lookups: CardLookups): string | undefined {
  const texts = [...new Set(members.flatMap((member) => lookups.connectionContext?.[member.sourceId] ?? []))];
  return texts.length === 0 ? undefined : texts.join(" / ");
}

function personDetails(view: ProposalView, lookups: CardLookups): Pick<ProposalCard, "origin" | "inStaff" | "sourcePage"> {
  if (view.kind !== "unknown_person" && view.kind !== "side_unknown") return {};
  return { sourcePage: sourcePageOf(view, lookups), origin: originOf(view, lookups), inStaff: view.kind === "unknown_person" ? staffNotes(view, lookups) : [] };
}

/** The facts of a person's row: a roster row has the date and the position, a protocol row what happened. */
function personFacts(after: Record<string, unknown>, teams: { home: string; away: string } | undefined): string[] {
  const content = asRecord(after.content);
  const row = asRecord(asRecord(after.deferred).row);
  // A protocol stores an own goal on the side that got the goal; the person who scored it plays for the other one.
  const creditedKey = asText(content.side);
  const ownGoalAuthor = content.rowKind === "event" && content.kind === "own_goal" && content.role !== "second";
  const sideKey = ownGoalAuthor ? (creditedKey === "home" ? "away" : creditedKey === "away" ? "home" : creditedKey) : creditedKey;
  // With the team's name: «viesu pusē» alone reads as the opponent's, though we play away too.
  const team = sideKey === "home" || sideKey === "away" ? teams?.[sideKey] : undefined;
  const side = SIDE_TEXTS[sideKey] && team ? `${SIDE_TEXTS[sideKey]} (${team})` : SIDE_TEXTS[sideKey];
  const facts: (string | null | undefined)[] = [];
  switch (content.rowKind) {
    case "event":
      facts.push(`protokola notikums: ${EVENT_KIND_LABELS[asText(content.kind)] ?? asText(content.kind)}`, minuteText(content), side,
        ownGoalAuthor && teams?.[creditedKey as "home" | "away"] ? `vārti ieskaitīti: ${teams[creditedKey as "home" | "away"]}` : null,
        content.role === "second" ? "otrs dalībnieks (piespēle / nomainītais)" : null);
      break;
    case "lineup": {
      const number = asNumber(row.number) ?? asNumber(content.number);
      facts.push("protokola sastāvs", side, number === null ? null : `numurs ${number}`,
        row.isGoalkeeper === true ? "vārtsargs" : null, row.isCaptain === true ? "kapteinis" : null);
      break;
    }
    case "staff":
      facts.push(`komandas vadība: ${asText(row.roleText) || "loma avotā nav norādīta"}`, side);
      break;
    default: {
      const birthdate = asText(content.birthDate);
      return [
        birthdate ? `dzimšanas datums: ${formatIsoBirthdate(birthdate)}` : "dzimšanas datuma avotā nav",
        asText(content.position) ? `pozīcija: ${asText(content.position)}` : "pozīcijas avotā nav",
      ];
    }
  }
  return [...facts.filter((fact): fact is string => Boolean(fact)), NO_PROTOCOL_DATE];
}

/**
 * Whom or what the proposal is about, where the title, the game and "was → becomes" do not already say it: the person,
 * the changed field, the opponent of a logo.
 */
export function subjectOf(view: ProposalView, lookups: SubjectLookups): CardSubject | null {
  switch (view.kind) {
    case "unknown_person": case "side_unknown": {
      const after = asRecord(view.after);
      const name = asText(asRecord(after.content).name) || asText(asRecord(asRecord(after.deferred).row).name);
      return { name: name || null, facts: personFacts(after, view.gameId === null ? undefined : lookups.gameSides?.[view.gameId]) };
    }
    case "roster_missing": {
      const playerId = asNumber(asRecord(view.before).playerId);
      if (playerId === null) return null;
      return { name: lookups.playerNames?.[playerId] ?? `spēlētājs ${playerId}`, facts: [] };
    }
    case "manual_differs": case "late_change": case "sources_disagree": {
      const field = fieldOf(view.subjectKey);
      if (field === null) return null;
      const rosterRowId = /^entryroster:(\d+)\|/.exec(view.subjectKey)?.[1];
      if (rosterRowId !== undefined) {
        const label = field === "number" ? "numurs" : "pozīcija";
        return { name: lookups.rosterRowNames?.[Number(rosterRowId)] ?? null, facts: [`pieteikuma saraksts: ${label}`] };
      }
      const label = GAME_FIELD_LABELS[field as GameField];
      return label ? { name: null, facts: [`lauks: ${label}`] } : null;
    }
    case "logo_manual": {
      const name = /^opponent:[^|]*\|[^|]*\|(.*)$/.exec(view.subjectKey)?.[1];
      return name ? { name, facts: ["pretinieks"] } : null;
    }
    default: return null;
  }
}

/** The stored message where it says more than the title does. */
const KINDS_WITH_A_NOTE: ReadonlySet<ProposalKind> = new Set(["late_change", "same_time", "reread"]);

export function noteOf(kind: ProposalKind, message: string): string | null {
  return KINDS_WITH_A_NOTE.has(kind) ? message : null;
}

function sideRefEntryId(value: unknown): number | null {
  const ref = asRecord(value);
  return ref.kind === "entry" ? asNumber(ref.entryId) : null;
}

function sideRefOpponentId(value: unknown): number | null {
  const ref = asRecord(value);
  return ref.kind === "opponent" ? asNumber(ref.opponentId) : null;
}

function sideInput(view: ProposalView, lookups: CardLookups): CardInput {
  const { home, away } = (view.gameId === null ? undefined : lookups.sidePlayers[view.gameId]) ?? { home: null, away: null };
  const after = asRecord(view.after);
  const kind = asText(asRecord(after.content).kind) || asText(asRecord(asRecord(after.deferred).row).kind);
  return kind === "own_goal" ? { type: "side", home: away, away: home, ownGoal: true } : { type: "side", home, away };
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
    case "game_missing": return { type: "missing", connection: connectionOf(view, lookups) };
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
    case "side_unknown": return sideInput(view, lookups);
    case "same_game": {
      const candidates = asList(asRecord(view.before).candidates).filter(isRecord).flatMap((candidate): GameOption[] => {
        const gameId = asNumber(candidate.gameId);
        return gameId === null ? [] : [{ gameId, label: lookups.gameLabels[gameId] ?? `spēle ${gameId}` }];
      });
      return { type: "sameGame", candidates };
    }
    case "no_time": return { type: "time", needsVenue: observationsOf(view).some((observation, index) => index === 0 && asNumber(observation.venueId) === null) };
    case "no_venue": return { type: "newGameVenue" };
    case "new_game_variant":
      return { type: "variant", variants: observationsOf(view).flatMap((observation): VariantOption[] => {
        const sourceId = asNumber(observation.sourceId);
        return sourceId === null ? [] : [{ sourceId, text: `${lookups.connectionNames[sourceId] ?? `avots ${sourceId}`}: ${observationText(observation, lookups.venueNames)}` }];
      }) };
    // Rows that differ cannot be called one game: which of them would be it is unknown.
    case "same_time": return { type: asRecord(view.before).identical === true ? "oneGame" : "rejectOnly" };
    default: return { type: "rejectOnly" };
  }
}

/** Questions about a name: the games waiting for the answer are recorded with them (plan.ts). */
const NAME_KINDS: ReadonlySet<ProposalKind> = new Set(["unknown_opponent", "looks_like_us", "id_conflict", "unknown_venue"]);
/** Questions about one new game itself: what the sources say about it is the question. */
const NEW_GAME_KINDS: ReadonlySet<ProposalKind> = new Set(["same_game", "no_time", "no_venue", "new_game_variant", "same_time"]);

const gameOrder = (game: Record<string, unknown>) => `${asText(game.date)} ${asText(game.time)} ${asText(game.home)}`;

function notCreatedOf(members: readonly ProposalView[]): ProposalCard["notCreated"] {
  const { kind } = members[0];
  if (NEW_GAME_KINDS.has(kind)) return { games: [...new Set(members.flatMap(observationsOf).map(gameText))] };
  if (!NAME_KINDS.has(kind)) return null;
  const recorded = members.map((member) => asRecord(member.before).games);
  if (!recorded.every(Array.isArray)) return { games: null };
  const waiting = recorded.flat().filter(isRecord).sort((a, b) => gameOrder(a).localeCompare(gameOrder(b)));
  return { games: [...new Set(waiting.map(gameText))] };
}

/** What a closed proposal was about, where `subjectOf` says nothing: the name asked about, or the new game. */
export function aboutText(view: ProposalView): string | null {
  if (NAME_KINDS.has(view.kind)) return asText(asRecord(view.after).name) || null;
  if (NEW_GAME_KINDS.has(view.kind)) return [...new Set(observationsOf(view).map(gameText))].join(" | ") || null;
  return null;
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

const connectionOf = (view: ProposalView, lookups: CardLookups) => lookups.connectionNames[view.sourceId] ?? `avots ${view.sourceId}`;

/** A replacement of the whole protocol: the source's new one, or the one of each connection that disagrees. */
function protocolOf(view: ProposalView, lookups: CardLookups, members: ProposalView[]): Pick<ProposalCard, "protocol"> {
  const offered = view.kind === "protocol_changed" ? (member: ProposalView) => member.after
    : view.kind === "sources_disagree" && fieldOf(view.subjectKey) === "protocol" ? (member: ProposalView) => asRecord(member.after).value
      : null;
  if (offered === null) return {};
  const names = { players: lookups.playerNames ?? {}, staff: lookups.staffNames ?? {} };
  // "protocol_changed" of two connections is one card answered through the first; a disagreement offers each.
  const shown = view.kind === "protocol_changed" ? [view] : members;
  return { protocol: { members: shown.map((member) => ({
    proposalId: member.id, connection: connectionOf(member, lookups),
    diff: diffProtocols(member.before, offered(member), names, { needsQuestions: view.kind === "protocol_changed", turnedDown: lookups.turnedDown?.[member.id] }),
  })) } };
}

function seenOf(members: readonly ProposalView[], lookups: CardLookups): Pick<ProposalCard, "seen"> {
  const times = members.flatMap((member) => lookups.lastSeenAt?.[member.id] ?? []);
  return times.length === 0 ? {} : { seen: formatRunTime(Math.max(...times)) };
}

/** One card to be: the proposals of one kind and key, and the other questions about the same person. */
export type ProposalGroup = { key: string; members: ProposalView[]; samePerson: ProposalView[] };

/**
 * The open proposals the screen shows, one group per card. The only rule of what counts as a card, so the numbers in
 * the menu, on the tabs and on the home never differ from the cards listed.
 */
export function groupProposals(
  views: readonly ProposalView[], kinds: readonly ProposalKind[], connectionInfo: Readonly<Record<number, { enabled?: boolean }>>,
): ProposalGroup[] {
  const wanted = new Set(kinds);
  const groups = new Map<string, ProposalView[]>();
  for (const view of [...views].sort((a, b) => a.id - b.id)) {
    if (view.status !== "open" || !wanted.has(view.kind)) continue;
    // A turned-off connection no longer speaks: its proposals are not shown, so a card is always answered through an
    // enabled connection (the answer to a disabled one is refused).
    if (connectionInfo[view.sourceId]?.enabled === false) continue;
    // A game gone from two connections, or repeated in two lists, is two questions: each is answered for its own.
    const key = view.kind === "game_missing" || view.kind === "same_time" ? `${view.kind}|${view.subjectKey}|${view.sourceId}` : `${view.kind}|${view.subjectKey}`;
    groups.set(key, [...(groups.get(key) ?? []), view]);
  }
  const keyOf = new Map([...groups].map(([key, members]) => [members[0].id, key]));
  const people = samePersonGroups([...groups.values()].map((members) => members[0]));
  const followers = new Set(people.flatMap((ids) => ids.slice(1)));
  const samePerson = new Map(people.map((ids) => [ids[0], ids.slice(1).map((id) => groups.get(keyOf.get(id)!)![0])]));
  return [...groups]
    .filter(([, members]) => !followers.has(members[0].id))
    .map(([key, members]) => ({ key, members, samePerson: samePerson.get(members[0].id) ?? [] }));
}

/**
 * How many rows the screens would list for these open proposals, questions and suggestions together: one person asked
 * about in game after game is one. For a number of proposals told outside the lists (what a save or a merge closes).
 */
export function countCards(views: readonly ProposalView[], connectionInfo: Readonly<Record<number, { enabled?: boolean }>> = {}): number {
  return groupProposals(views, [...QUESTION_KINDS, ...SUGGESTION_KINDS], connectionInfo).length;
}

/** One connection's open questions as its list shows them. */
export function countQuestionsOf(
  views: readonly ProposalView[], sourceId: number, connectionInfo: Readonly<Record<number, { enabled?: boolean }>>,
): number {
  return groupProposals(views.filter((view) => view.sourceId === sourceId), QUESTION_KINDS, connectionInfo).length;
}

/**
 * Cards of the open proposals of the given kinds, oldest first. Same kind and key: one card (the lowest id answers);
 * a disagreement's members are its choices.
 */
export function buildCards(views: readonly ProposalView[], kinds: readonly ProposalKind[], lookups: CardLookups): ProposalCard[] {
  const groups = groupProposals(views, kinds, lookups.connectionInfo);
  return groups.map(({ key, members, samePerson }): ProposalCard => {
    const view = members[0];
    const names = members.map((member) => lookups.connectionNames[member.sourceId] ?? `avots ${member.sourceId}`);
    return {
      key, kind: view.kind, title: KIND_TITLES[view.kind], message: noteOf(view.kind, view.message), subject: subjectOf(view, lookups), proposalId: view.id, version: view.version,
      connections: [...new Set(names)], gameId: view.gameId, gameLabel: view.gameId === null ? null : lookups.gameLabels[view.gameId] ?? null,
      ...textsOf(view, lookups, members), ...samePersonDetails(view, inputOf(view, lookups, members), samePerson, lookups), duplicates: members.slice(1).map((member) => ({ proposalId: member.id, version: member.version })),
      notCreated: notCreatedOf(members), context: contextOf(members, lookups),
      ...(view.kind === "unknown_person" || view.kind === "side_unknown" ? {} : { sourcePage: gamePageOf(members, lookups) }), ...personDetails(view, lookups), ...protocolOf(view, lookups, members), ...seenOf(members, lookups),
    };
  });
}

/** The text of the card's "apply" button. */
export function applyLabel(card: ProposalCard): string {
  return card.input.type === "oneGame" ? "Tā ir viena spēle" : "Piemērot";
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
    case "plain": case "oneGame": return true;
    case "pick": return pick !== null;
    case "time": return draft?.kind === "newGame" && (draft.time ?? "").trim() !== "" && (!card.input.needsVenue || (draft.venueId ?? 0) > 0);
    case "newGameVenue": return draft?.kind === "newGame" && (draft.venueId ?? 0) > 0;
    case "variant": return draft?.kind === "newGame" && draft.sourceId !== undefined;
    default: return draftReady(draft);
  }
}
