// Which open «who is it?» questions are about one person: a roster row and the same name in game after game. The page
// shows them as one row and one answer goes to all of them (answer.ts), so nobody is created once per appearance. One
// rule for both. Only questions of one connection and one of our entries join (a game between two of them has people of
// both), and only where nothing says there may be two people. Pure.
import { nameKey, nameWords } from "@/lib/player-import";

export type PersonQuestion = {
  id: number; sourceId: number; kind: string; subjectKey: string; gameId: number | null; after: unknown;
  /** Our entry the person belongs to (questionEntryId); null when it cannot be told, and the question stays alone. */
  entryId: number | null;
};

const ROSTER_KEY = /^who:entry:/;
const STAFF_KEY = /^who:game:\d+\|staff\|/;
const LINEUP_KEY = /^who:game:\d+\|lineup\|/;
const ROSTER_ENTRY = /^who:entry:(\d+)\|/;
const GAME_SIDE = /^who:game:\d+\|[^|]+\|[^|]+\|(home|away)\|/;

/** The entry of a "who is it?" question: a roster's own, or the game's entry on the side the row was read on. */
export function questionEntryId(
  subjectKey: string, game: { homeEntryId: number | null; awayEntryId: number | null } | undefined, after?: unknown,
): number | null {
  const roster = ROSTER_ENTRY.exec(subjectKey);
  if (roster) return Number(roster[1]);
  // An own goal is stored on the side it counts for, which is not its scorer's: his entry cannot be told.
  if (record(record(after).content).kind === "own_goal") return null;
  const side = GAME_SIDE.exec(subjectKey)?.[1];
  if (!game || side === undefined) return null;
  return side === "home" ? game.homeEntryId : game.awayEntryId;
}

type Row = {
  question: PersonQuestion;
  personId: string | null;
  /** What happened, for a protocol row: its kind of row and the person's part in it. */
  part: string;
  /** A roster row's own birth date; a protocol has none. */
  birthDate: string | null;
  /** How many people on file a protocol row resembled when it was asked. */
  onFile: number;
  /** Birth dates of the roster rows of this name that still waited when the protocol was read, one for each row. */
  pending: (string | null)[];
};

const record = (value: unknown): Record<string, unknown> => (typeof value === "object" && value !== null ? value as Record<string, unknown> : {});
const text = (value: unknown): string | null => (typeof value === "string" && value !== "" ? value : null);

function rowOf(question: PersonQuestion): Row {
  const after = record(question.after);
  const content = record(after.content);
  const pending = Array.isArray(after.pending) ? after.pending.map(record).filter((row) => row.sourceId === question.sourceId) : [];
  return {
    question, personId: text(content.personId) ?? text(record(record(after.deferred).row).personId),
    part: [content.rowKind, content.kind, content.role].join("|"),
    onFile: Array.isArray(after.candidates) ? after.candidates.length : 0,
    birthDate: text(content.birthDate), pending: pending.map((row) => text(row.birthDate)),
  };
}

/** Two numbers of the source are two people. */
const contradicts = (a: Row, b: Row) => a.personId !== null && b.personId !== null && a.personId !== b.personId;

/** The roster question a protocol row belongs to; "none" — no roster row of the name waits; "unsure" — it stays alone. */
function rosterOf(row: Row, rosters: readonly Row[]): Row | "none" | "unsure" {
  const byNumber = row.personId === null ? [] : rosters.filter((roster) => roster.personId === row.personId);
  if (byNumber.length === 1) return byNumber[0];
  if (row.pending.length > 1) return "unsure";
  const fitting = row.pending.length === 1 ? rosters.filter((roster) => roster.birthDate === row.pending[0]) : rosters;
  if (fitting.length === 0) return "none";
  return fitting.length === 1 && !contradicts(row, fitting[0]) ? fitting[0] : "unsure";
}

/**
 * Rows that must stay alone: two identical parts of one game (two goals, say) of a name nothing tells apart — no
 * source number, no roster row, no line-up with the name once — may be two namesakes, each answered for itself.
 */
function maybeNamesakes(rows: readonly Row[], lineupGames: ReadonlySet<number | null>): Set<Row> {
  const doubtful = rows.filter((row) => row.personId === null && row.pending.length === 0 && !lineupGames.has(row.question.gameId));
  const partOf = (row: Row) => `${row.question.gameId}|${row.part}`;
  return new Set(doubtful.filter((row) => doubtful.some((other) => other !== row && partOf(other) === partOf(row))));
}

/** Protocol rows with no roster question: one person, unless the source numbers or the dates say there are several. */
function looseGroups(rows: readonly Row[]): Row[][] {
  const numbers = new Set(rows.flatMap((row) => (row.personId === null ? [] : [row.personId])));
  const keyOf = (row: Row) => {
    if (numbers.size > 1) return row.personId ?? `alone ${row.question.id}`;
    return row.pending[0] ?? "";
  };
  const groups = new Map<string, Row[]>();
  for (const row of rows) groups.set(keyOf(row), [...(groups.get(keyOf(row)) ?? []), row]);
  return [...groups.values()];
}

/** The groups of one name in one connection's players or staff. */
function groupsOfName(rows: readonly Row[], staff: boolean): Row[][] {
  const alone = () => rows.map((row) => [row]);
  // A lone surname may be anybody.
  if (nameWords(text(record(record(rows[0].question.after).content).name) ?? "").length < 2) return alone();
  if (staff) return [[...rows]];
  // Two line-up rows of one name in one game are two people, and so nobody can tell whose the other rows are.
  const lineups = rows.filter((row) => LINEUP_KEY.test(row.question.subjectKey)).map((row) => row.question.gameId);
  const lineupGames = new Set(lineups);
  if (lineupGames.size < lineups.length) return alone();
  const rosters = rows.filter((row) => ROSTER_KEY.test(row.question.subjectKey));
  const byRoster = new Map<Row, Row[]>(rosters.map((roster) => [roster, [roster]]));
  const unsure: Row[][] = [];
  const loose: Row[] = [];
  for (const row of rows) {
    if (ROSTER_KEY.test(row.question.subjectKey)) continue;
    // Without a source number, a row that may be one of two people on file, or one on file as well as a newcomer on
    // the roster, is anybody's guess.
    const waiting = row.pending.length > 0 || rosters.length > 0;
    const torn = row.personId === null && (row.onFile > 1 || (row.onFile === 1 && waiting));
    const roster = torn ? "unsure" : rosterOf(row, rosters);
    if (roster === "none") loose.push(row);
    else if (roster === "unsure") unsure.push([row]);
    else byRoster.get(roster)!.push(row);
  }
  const apart = maybeNamesakes(loose, lineupGames);
  return [...byRoster.values(), ...looseGroups(loose.filter((row) => !apart.has(row))), ...[...apart].map((row) => [row]), ...unsure];
}

/**
 * Open «who is it?» questions as groups of question numbers, one for each person; the first of a group is the one the
 * answer is given to: the roster row (it has the birth date), else a row with the source's number, else the oldest.
 */
export function samePersonGroups(questions: readonly PersonQuestion[]): number[][] {
  const names = new Map<string, Row[]>();
  for (const question of [...questions].sort((a, b) => a.id - b.id)) {
    if (question.kind !== "unknown_person") continue;
    const name = nameKey(text(record(record(question.after).content).name) ?? "");
    const own = name && question.entryId !== null ? name : `#${question.id}`;
    const key = `${question.sourceId}|${STAFF_KEY.test(question.subjectKey) ? "staff" : "player"}|${question.entryId}|${own}`;
    names.set(key, [...(names.get(key) ?? []), rowOf(question)]);
  }
  const rank = (row: Row) => (ROSTER_KEY.test(row.question.subjectKey) ? 0 : row.personId !== null ? 1 : 2);
  return [...names.entries()].flatMap(([key, rows]) => groupsOfName(rows, key.split("|")[1] === "staff"))
    .map((group) => [...group].sort((a, b) => rank(a) - rank(b) || a.question.id - b.question.id).map((row) => row.question.id));
}
