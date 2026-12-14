// The shared offline preview ("Pārbaude") for a roster typed or pasted by the admin: "Importēt sarakstu" on Komandas →
// Sastāvs and "Ielīmēt tekstu" / "Pievienot manuāli" on an entry's Pieteikums. One text line with a name is one plan row. Each row is either picked on a reliable
// sign or a "Kas tas ir?" question; the admin answers every question (an existing player, a new player, or
// "neimportēt") before saving, and the save writes as the admin. Nothing of the preview is stored: the browser keeps
// the text and the answers, and the save rebuilds the plan from the database and compares each row's version with
// the one the admin saw (a difference marks the row "novecojis" and nothing is saved).
//
// Pure, so the server (building and saving) and the browser (statuses, the Save button) share it. The network sync
// extends the same model later: rows from a connection carry their origin, may stay unanswered as stored questions,
// and draw candidates from what the run read.
import { formatIsoBirthdate, parseBirthdateIso } from "@/lib/birthdate";
import { isPersonStatus, type PersonStatus, STATUS_LABELS } from "@/lib/club-labels";
import { nameKey, nameWords, type ParseOptions, parseRoster } from "@/lib/player-import";
import { type MatchablePlayer, matchPerson, type PersonCandidate } from "@/lib/preview/person-match";
import { versionOf } from "@/lib/preview/version";

/** How a row was obtained: it decides the journal actor and whether a question may stay open (only from a source). */
export type RowOrigin = { kind: "paste" } | { kind: "manual" };

/** One row of input: a name and what the text gave about the person. */
export type PreviewLine = {
  lineNumber: number;
  text: string;
  name: string;
  /** "YYYY-MM-DD", only for a full valid date. */
  birthdate: string | null;
  number: number | null;
  position: string | null;
  /** What the text said that cannot be used (a year alone, a date that does not exist). */
  note: string | null;
};

/** A roster row on file, as far as the import may change it. Entry rosters have no "aizgājis": always false there. */
export type RosterRowState = { id: number; playerId: number; number: number | null; position: string | null; hasLeft: boolean };

/** What the plan is built from: every player (with name variants) and the roster being filled. */
export type RosterSnapshot = { players: MatchablePlayer[]; rosterRows: RosterRowState[] };

/** The roster being filled: a club team's roster of one season, or an entry's roster. */
export type RosterScope = { kind: "team"; teamId: number; seasonId: number } | { kind: "entry"; entryId: number };

/** The start of every row key of one roster: `who:team:<team>:<season>` or `who:entry:<entry>`. */
export function rowKeyPrefix(scope: RosterScope): string {
  return scope.kind === "team" ? `who:team:${scope.teamId}:${scope.seasonId}` : `who:entry:${scope.entryId}`;
}

export type PlanRow = {
  /** Stable while the input and the database stay the same: `<rowKeyPrefix>|<name>|<date>|<n>`. */
  key: string;
  origin: RowOrigin;
  line: PreviewLine;
  candidates: PersonCandidate[];
  autoPlayerId: number | null;
  suggestedId: number | null;
  /** A pasted line that is likely not a person: one word, no date and nobody on file it could be. Left unanswered. */
  unrecognized: boolean;
  version: string;
};

export type RosterPlan = {
  scope: RosterScope;
  rows: PlanRow[];
  /** The current roster rows of the candidates, by player id: "было" of each change. */
  rosterRows: Record<number, RosterRowState>;
};

export type NewPlayerAnswer = {
  kind: "new";
  name: string;
  /** As typed, "DD.MM.GGGG.". */
  birthdate: string;
  status: PersonStatus;
  approximateDate: boolean;
};
export type PersonAnswer = { kind: "player"; playerId: number } | NewPlayerAnswer | { kind: "skip" };
export type Answers = Record<string, PersonAnswer>;

/** What a preview save did. */
export type PreviewSaveCounts = { createdPlayers: number; added: number; changed: number; unchanged: number };
/** A save's answer: done, refused with a message, or nothing saved because rows went out of date ("novecojis"). */
export type PreviewSaveResult = { ok: PreviewSaveCounts } | { error: string } | { stale: { plan: RosterPlan; staleKeys: string[] } };

export type RowStatus = "save" | "waiting" | "incomplete" | "unrecognized" | "unchanged" | "skipped" | "stale";
export const ROW_STATUS_LABELS: Record<RowStatus, string> = {
  save: "tiks saglabāts",
  waiting: "gaida atbildi",
  incomplete: "jāpapildina",
  unrecognized: "nav atpazīts",
  unchanged: "bez izmaiņām",
  skipped: "netiks importēts",
  stale: "novecojis",
};

/** Status of a new player when the admin has not chosen one. Every preview fills a roster of OUR team (a team's season
 *  roster or an entry's), so the person is the club's; "nav no kluba" is picked by hand for a real guest. */
export const DEFAULT_NEW_STATUS: PersonStatus = "active";

/** The text's rows, dates as the database stores them. */
export function previewLines(text: string, options: ParseOptions = {}): PreviewLine[] {
  return parseRoster(text, options).lines.map((line) => {
    const iso = line.birthdate === null ? null : parseBirthdateIso(line.birthdate);
    const note = line.invalidDate !== null
      ? `Nederīgs datums: ${line.invalidDate}`
      : line.birthYear !== null ? `Tikai gads (${line.birthYear}), bez datuma` : null;
    return {
      lineNumber: line.lineNumber,
      text: line.text,
      name: line.name,
      birthdate: iso?.ok ? iso.value : null,
      number: line.number,
      position: line.position,
      note,
    };
  });
}

/** One row of "Pievienot manuāli": the admin's own fields instead of a text line. */
export type ManualRow = {
  name: string;
  /** As typed, "DD.MM.GGGG."; empty when unknown. */
  birthdate: string;
  number: number | null;
  position: string | null;
};

/** The manual rows as preview lines; rows without a name are left out (an empty row of the form). */
export function manualLines(rows: readonly ManualRow[]): PreviewLine[] {
  return rows.flatMap((row, index): PreviewLine[] => {
    const name = row.name.replace(/\s+/g, " ").trim();
    if (!name) return [];
    const typedDate = row.birthdate.trim();
    const iso = typedDate ? parseBirthdateIso(typedDate) : null;
    return [{
      lineNumber: index + 1,
      text: [name, typedDate, row.number === null ? null : `Nr ${row.number}`, row.position].filter(Boolean).join(" · "),
      name,
      birthdate: iso?.ok ? iso.value : null,
      number: row.number,
      position: row.position,
      note: iso && !iso.ok ? `Nederīgs datums: ${typedDate}` : null,
    }];
  });
}

export function buildRosterPlan(scope: RosterScope, lines: readonly PreviewLine[], snapshot: RosterSnapshot, origin: RowOrigin): RosterPlan {
  const rosterRows: Record<number, RosterRowState> = {};
  for (const row of snapshot.rosterRows) rosterRows[row.playerId] = row;
  const inRoster = new Set(snapshot.rosterRows.filter((row) => !row.hasLeft).map((row) => row.playerId));
  const taken = new Set<number>();
  const occurrences = new Map<string, number>();
  const shownRosterRows: Record<number, RosterRowState> = {};

  const rows = lines.map((line): PlanRow => {
    const identity = `${nameKey(line.name)}|${line.birthdate ?? ""}`;
    const occurrence = occurrences.get(identity) ?? 0;
    occurrences.set(identity, occurrence + 1);
    const match = matchPerson(line, snapshot.players, inRoster, taken);
    if (match.autoPlayerId !== null) taken.add(match.autoPlayerId);
    const candidateRows = match.candidates.map((candidate) => rosterRows[candidate.id] ?? null);
    for (const row of candidateRows) if (row) shownRosterRows[row.playerId] = row;
    return {
      key: `${rowKeyPrefix(scope)}|${identity}|${occurrence}`,
      origin,
      line,
      ...match,
      unrecognized: origin.kind === "paste" && line.birthdate === null && match.candidates.length === 0 && nameWords(line.name).length < 2,
      version: versionOf({
        line: [line.name, line.birthdate, line.number, line.position],
        candidates: match.candidates.map((candidate) => [candidate.id, candidate.name, candidate.birthdate, candidate.adminNote, candidate.byVariant]),
        rosterRows: candidateRows.map((row) => row && [row.id, row.number, row.position, row.hasLeft]),
        picked: [match.autoPlayerId, match.suggestedId],
      }),
    };
  });
  return { scope, rows, rosterRows: shownRosterRows };
}

/**
 * The rows of a preview in two groups: `sure` — picked by name and date, nothing to choose, shown folded; `open` —
 * everything that asks something. `reopened` are rows that came back out of date. The split does not follow the
 * admin's answers, so a row never moves while it is being looked at.
 */
export function splitSureRows(plan: RosterPlan, reopened: ReadonlySet<string>): { sure: PlanRow[]; open: PlanRow[] } {
  const isSure = (row: PlanRow) => row.autoPlayerId !== null && !reopened.has(row.key);
  return { sure: plan.rows.filter(isSure), open: plan.rows.filter((row) => !isSure(row)) };
}

/** The answer in force: the admin's, or the reliable pick of a row the admin left alone. */
export function effectiveAnswer(row: PlanRow, answers: Answers): PersonAnswer | null {
  return answers[row.key] ?? (row.autoPlayerId === null ? null : { kind: "player", playerId: row.autoPlayerId });
}

/** The answer offered for a new player: the row's name and date, status "aktīvs". */
export function newPlayerAnswer(row: PlanRow): NewPlayerAnswer {
  return {
    kind: "new",
    name: row.line.name,
    birthdate: row.line.birthdate === null ? "" : formatIsoBirthdate(row.line.birthdate),
    status: DEFAULT_NEW_STATUS,
    approximateDate: false,
  };
}

/** Answers a fresh preview starts with: rows nobody on file fits start as a new player (still editable). */
export function initialAnswers(plan: RosterPlan): Answers {
  const answers: Answers = {};
  for (const row of plan.rows) if (row.candidates.length === 0 && !row.unrecognized) answers[row.key] = newPlayerAnswer(row);
  return answers;
}

/** "Apstiprināt ieteiktos": the hint becomes the answer of every unanswered row that has one (a single candidate
 *  whose date is neither approximate nor contradicted). Rows with two or more candidates are never answered here. */
export function confirmSuggested(plan: RosterPlan, answers: Answers): Answers {
  const next = { ...answers };
  for (const row of plan.rows) {
    if (next[row.key] || row.suggestedId === null) continue;
    next[row.key] = { kind: "player", playerId: row.suggestedId };
  }
  return next;
}

export type RosterFields = { number: number | null; position: string | null; hasLeft: boolean };
export type RosterChange =
  | { kind: "add"; after: RosterFields }
  | { kind: "update"; before: RosterFields; after: RosterFields }
  | { kind: "none" };

/** What saving the row does to the roster: the text's number and position fill in, an empty one keeps the stored
 *  value, and a player marked "aizgājis" comes back. The player's own card never changes. */
export function rosterChange(line: PreviewLine, existing: RosterRowState | null): RosterChange {
  if (!existing) return { kind: "add", after: { number: line.number, position: line.position, hasLeft: false } };
  const before = { number: existing.number, position: existing.position, hasLeft: existing.hasLeft };
  const after = { number: line.number ?? existing.number, position: line.position ?? existing.position, hasLeft: false };
  const same = before.number === after.number && before.position === after.position && before.hasLeft === after.hasLeft;
  return same ? { kind: "none" } : { kind: "update", before, after };
}

export function changeFor(plan: RosterPlan, row: PlanRow, answer: PersonAnswer | null): RosterChange | null {
  if (!answer || answer.kind === "skip") return null;
  return rosterChange(row.line, answer.kind === "player" ? plan.rosterRows[answer.playerId] ?? null : null);
}

export function rowStatus(plan: RosterPlan, row: PlanRow, answers: Answers, staleKeys: ReadonlySet<string> = new Set()): RowStatus {
  if (staleKeys.has(row.key)) return "stale";
  const answer = effectiveAnswer(row, answers);
  if (!answer) return row.unrecognized ? "unrecognized" : "waiting";
  if (answer.kind === "skip") return "skipped";
  if (answer.kind === "new") return "error" in checkNewPlayer(answer) ? "incomplete" : "save";
  return changeFor(plan, row, answer)?.kind === "none" ? "unchanged" : "save";
}

/** A row ready to write: who it is and what changes. */
export type ResolvedRow = {
  row: PlanRow;
  person: { kind: "player"; playerId: number } | { kind: "new"; name: string; birthdate: string; status: PersonStatus; approximateDate: boolean };
  change: RosterChange;
};

function lineLabel(row: PlanRow): string {
  return `${row.line.lineNumber}. rinda (${row.line.name})`;
}

/** The new player of an answer as it would be written, or what is still missing. */
function checkNewPlayer(answer: NewPlayerAnswer): { ok: Extract<ResolvedRow["person"], { kind: "new" }> } | { error: string } {
  const name = answer.name.replace(/\s+/g, " ").trim();
  if (!name) return { error: "jaunam spēlētājam vajag vārdu un uzvārdu." };
  if (!answer.birthdate.trim()) return { error: "jaunam spēlētājam vajag dzimšanas datumu." };
  const birthdate = parseBirthdateIso(answer.birthdate);
  if (!birthdate.ok) return { error: birthdate.error };
  if (!isPersonStatus(answer.status)) return { error: "jāizvēlas statuss." };
  return { ok: { kind: "new", name, birthdate: birthdate.value, status: answer.status, approximateDate: answer.approximateDate } };
}

/**
 * Checks every answer against the plan and returns the rows to write. Refuses an unanswered row, a player who is not
 * among the row's candidates, an incomplete new player, and one person picked for two rows. The refusal names every
 * such row, one per line.
 */
export function resolvePlan(plan: RosterPlan, answers: Answers): { ok: ResolvedRow[] } | { error: string } {
  const resolved: ResolvedRow[] = [];
  const problems: string[] = [];
  const pickedBy = new Map<number, PlanRow>();
  for (const row of plan.rows) {
    const answer = effectiveAnswer(row, answers);
    if (!answer) {
      problems.push(row.unrecognized
        ? `${lineLabel(row)}: nav atpazīts — izvēlieties „neimportēt” vai ievadiet spēlētāja datus.`
        : `${lineLabel(row)}: jāatbild, kas tas ir.`);
      continue;
    }
    if (answer.kind === "skip") continue;
    if (answer.kind === "player") {
      if (!row.candidates.some((candidate) => candidate.id === answer.playerId)) {
        problems.push(`${lineLabel(row)}: izvēlētais spēlētājs nav starp piedāvātajiem.`);
        continue;
      }
      const earlier = pickedBy.get(answer.playerId);
      if (earlier) {
        problems.push(`${lineLabel(row)} un ${lineLabel(earlier)}: viens spēlētājs izvēlēts divām rindām.`);
        continue;
      }
      pickedBy.set(answer.playerId, row);
      resolved.push({ row, person: answer, change: rosterChange(row.line, plan.rosterRows[answer.playerId] ?? null) });
      continue;
    }
    const person = checkNewPlayer(answer);
    if ("error" in person) problems.push(`${lineLabel(row)}: ${person.error}`);
    else resolved.push({ row, person: person.ok, change: rosterChange(row.line, null) });
  }
  return problems.length > 0 ? { error: problems.join("\n") } : { ok: resolved };
}

/** "aktīvs / bijušais / nav no kluba" for the new-player status choice, in this order. */
export const NEW_PLAYER_STATUSES = (["active", "former", "external"] as const).map((status) => ({ status, label: STATUS_LABELS[status] }));
