import { parseBirthdateIso } from "@/lib/birthdate";
import { DEFAULT_NEW_PERSON_STATUS } from "@/lib/admin-sync/drafts";
import { type Choice, choiceError, type SeenQuestion } from "@/lib/sync/proposals/answer";

// Input of the answers to the sync's proposals: what a Server Action got from the browser (`unknown`) becomes the
// proposal number, the version the admin saw and a `Choice`, or a message for the admin. The choice is checked
// here before any function of the answers module is called (ids, dates, statuses, the time of a new game).

export type ParsedAnswer = { proposalId: number; version: string; choice: Choice | undefined; samePerson?: SeenQuestion[] };
export type ParsedBatch = { answers: Record<number, Choice>; versions: Record<number, string>; samePerson?: Record<number, SeenQuestion[]> };

export const INPUT_TEXTS = {
  invalid: "Nederīgs pieprasījums.",
  nothing: "Nav nevienas atbildes.",
  twice: "Viens jautājums norādīts divreiz.",
} as const;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isId = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) > 0;
const trimmed = (value: unknown): string => (typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "");

const SHORT_TIME = /^\d:[0-5]\d$/;

/** "9:30" is "09:30"; any other text is left for the choice check to refuse. */
function normalizeTime(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const text = value.trim();
  return SHORT_TIME.test(text) ? `0${text}` : text;
}

const optionalId = (value: unknown): number | undefined => (value === undefined || value === null || value === "" ? undefined : (value as number));

const isSeen = (value: unknown): value is SeenQuestion =>
  isRecord(value) && isId(value.proposalId) && typeof value.version === "string" && value.version !== "";

/** The other questions a person's row showed; null when the list is not one. */
function seenQuestions(value: unknown): { samePerson?: SeenQuestion[] } | null {
  if (value === undefined) return {};
  if (!Array.isArray(value) || !value.every(isSeen)) return null;
  return value.length === 0 ? {} : { samePerson: value.map(({ proposalId, version }) => ({ proposalId, version })) };
}

/** The draft as the `Choice` it stands for (the typed birthdate becomes a stored date); errors are messages. */
export function choiceFromDraft(raw: unknown): { choice: Choice } | { error: string } {
  if (!isRecord(raw) || typeof raw.kind !== "string") return { error: INPUT_TEXTS.invalid };
  let choice: unknown;
  switch (raw.kind) {
    case "newPlayer": {
      const birthdate = typeof raw.birthdate === "string" && raw.birthdate.trim() !== "" ? parseBirthdateIso(raw.birthdate) : null;
      choice = {
        kind: "newPlayer", name: trimmed(raw.name), birthdate: birthdate?.ok ? birthdate.value : "",
        status: raw.status ?? DEFAULT_NEW_PERSON_STATUS, approximateDate: raw.approximateDate === true,
      };
      if (birthdate !== null && !birthdate.ok) return { error: birthdate.error };
      break;
    }
    case "newStaff": choice = { kind: "newStaff", name: trimmed(raw.name), status: raw.status ?? DEFAULT_NEW_PERSON_STATUS }; break;
    case "side": choice = { kind: "side", side: raw.side, playerId: raw.playerId ?? null }; break;
    case "newGame":
      choice = { kind: "newGame", sourceId: optionalId(raw.sourceId), venueId: optionalId(raw.venueId), time: normalizeTime(raw.time) };
      break;
    case "team": choice = { kind: "team", externalId: trimmed(raw.externalId) }; break;
    default: choice = { ...raw };
  }
  const error = choiceError(choice);
  return error === null ? { choice: choice as Choice } : { error };
}

/** One answer ("Piemērot" or "Noraidīt"): the proposal, the version shown and, where the question needs one, the draft. */
export function parseAnswer(input: unknown): { ok: ParsedAnswer } | { error: string } {
  if (!isRecord(input) || !isId(input.proposalId) || typeof input.version !== "string" || input.version === "") return { error: INPUT_TEXTS.invalid };
  const seen = seenQuestions(input.samePerson);
  if (seen === null) return { error: INPUT_TEXTS.invalid };
  const known = { proposalId: input.proposalId, version: input.version, ...seen };
  if (input.draft === undefined || input.draft === null) return { ok: { ...known, choice: undefined } };
  const parsed = choiceFromDraft(input.draft);
  return "error" in parsed ? parsed : { ok: { ...known, choice: parsed.choice } };
}

/**
 * «Saglabāt»: several answers at once, `{ items: [{ proposalId, version, draft }] }`. A bad draft names its proposal
 * in the message, so the admin finds the card.
 */
export function parseBatch(input: unknown): { ok: ParsedBatch } | { error: string; proposalId?: number } {
  if (!isRecord(input) || !Array.isArray(input.items)) return { error: INPUT_TEXTS.invalid };
  if (input.items.length === 0) return { error: INPUT_TEXTS.nothing };
  const answers: Record<number, Choice> = {};
  const versions: Record<number, string> = {};
  const samePerson: Record<number, SeenQuestion[]> = {};
  for (const item of input.items as unknown[]) {
    if (!isRecord(item) || !isId(item.proposalId) || typeof item.version !== "string" || item.version === "") return { error: INPUT_TEXTS.invalid };
    const seen = seenQuestions(item.samePerson);
    if (seen === null) return { error: INPUT_TEXTS.invalid };
    if (seen.samePerson) samePerson[item.proposalId] = seen.samePerson;
    if (item.proposalId in answers) return { error: INPUT_TEXTS.twice, proposalId: item.proposalId };
    const parsed = choiceFromDraft(item.draft);
    if ("error" in parsed) return { error: parsed.error, proposalId: item.proposalId };
    answers[item.proposalId] = parsed.choice;
    versions[item.proposalId] = item.version;
  }
  return { ok: { answers, versions, ...(Object.keys(samePerson).length === 0 ? {} : { samePerson }) } };
}

/** «Saglabāt» under the check of one connection: its number and the fingerprint of what the screen showed. */
export function parseSaveCheck(input: unknown): { sourceId: number; fingerprint: string } | null {
  const { sourceId, fingerprint } = (typeof input === "object" && input !== null ? input : {}) as { sourceId?: unknown; fingerprint?: unknown };
  return isId(sourceId) && typeof fingerprint === "string" && fingerprint !== "" ? { sourceId, fingerprint } : null;
}

/** «Atgriezt» of a remembered deleted game: the id of its sync_ignored_games row. */
export function parseIgnoredGameId(input: unknown): number | null {
  return isId(input) ? input : null;
}

/** What «Izveidot visus jaunos» needs to know of an open proposal (read from the database, never from the browser). */
export type CreatableView = { id: number; kind: string; sourceId: number; after: unknown };

/**
 * «Izveidot visus jaunos»: the answer "new" to every listed question that is an unknown opponent or an unknown venue.
 * What a question is comes from the database (`views`), not from the browser; anything else in the list (a name that
 * looks like ours, a person) is left alone. The same name in the same sport (a venue: the same name) is created once,
 * through the lowest proposal number: asked by several connections, or spelled in the keys of two source types, a second
 * "new" would only fail on the first one's row. The other asks are settled by the answer itself. The versions are the
 * ones the admin saw.
 */
export function parseCreateAll(
  input: unknown, views: readonly CreatableView[], sportOf: ReadonlyMap<number, number>,
): { ok: ParsedBatch } | { error: string } {
  if (!isRecord(input) || !Array.isArray(input.items)) return { error: INPUT_TEXTS.invalid };
  const byId = new Map(views.map((view) => [view.id, view]));
  const answers: Record<number, Choice> = {};
  const versions: Record<number, string> = {};
  const created = new Set<string>();
  const listed = (input.items as unknown[]).map((item) => {
    if (!isRecord(item) || !isId(item.proposalId) || typeof item.version !== "string" || item.version === "") return null;
    return { proposalId: item.proposalId, version: item.version };
  });
  if (listed.includes(null)) return { error: INPUT_TEXTS.invalid };
  for (const item of (listed as { proposalId: number; version: string }[]).sort((a, b) => a.proposalId - b.proposalId)) {
    const view = byId.get(item.proposalId);
    if (!view || (view.kind !== "unknown_opponent" && view.kind !== "unknown_venue")) continue;
    const name = trimmed((view.after as { name?: unknown } | null)?.name);
    const key = view.kind === "unknown_opponent" ? `opponent|${sportOf.get(view.sourceId)}|${name.toLowerCase()}` : `venue|${name.toLowerCase()}`;
    if (name !== "" && created.has(key)) continue;
    created.add(key);
    answers[item.proposalId] = view.kind === "unknown_opponent" ? { kind: "newOpponent" } : { kind: "newVenue" };
    versions[item.proposalId] = item.version;
  }
  return Object.keys(answers).length === 0 ? { error: "" } : { ok: { answers, versions } };
}

/** «Noraidīt» of a card: the proposals it stands for, each with the version the admin saw (`{ items: [...] }`). */
export function parseRejectGroup(input: unknown): { ok: { items: { proposalId: number; version: string; samePerson?: SeenQuestion[] }[] } } | { error: string } {
  if (!isRecord(input) || !Array.isArray(input.items) || input.items.length === 0) return { error: INPUT_TEXTS.invalid };
  const items: { proposalId: number; version: string; samePerson?: SeenQuestion[] }[] = [];
  for (const item of input.items as unknown[]) {
    if (!isRecord(item) || !isId(item.proposalId) || typeof item.version !== "string" || item.version === "") return { error: INPUT_TEXTS.invalid };
    if (items.some((known) => known.proposalId === item.proposalId)) return { error: INPUT_TEXTS.twice };
    const seen = seenQuestions(item.samePerson);
    if (seen === null) return { error: INPUT_TEXTS.invalid };
    items.push({ proposalId: item.proposalId, version: item.version, ...seen });
  }
  return { ok: { items } };
}
