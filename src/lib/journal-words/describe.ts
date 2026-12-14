// A journal row in plain words, as data: the heading («Spēles sastāvs: Kārlis», the game it belongs to, «mainīts») and
// one line per changed field. No markup here, so the table of today and a later feed by days share it.
import { formatIsoBirthdate } from "@/lib/birthdate";
import { formatFullDate } from "@/lib/date-display";
import { MERGE_INTO_KEY, MERGE_MARK_KEY, mergedFromOf } from "@/lib/write/merge-mark";
import { sameValue, type Snapshot } from "@/lib/write/table-keys";

import { CLICK_WORDS, type Field, type FieldFormat, journalTableLabel, MIGRATION_TABLE, TABLE_WORDS, type TableWords } from "./dictionary";
import {
  columnDefault, eventTime, headingOf, pairKeyData, type RecordRef, recordName, type Records, refId, refOf, referencedName, sideName,
} from "./names";

export type JournalChange = {
  id: number;
  table: string;
  recordKey: string;
  action: "create" | "update" | "delete";
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
};

export type ChangeLine =
  /** A value of a created or deleted record. */
  | { type: "value"; label: string; value: string }
  | { type: "change"; label: string; before: string; after: string }
  | { type: "note"; text: string };

export type JournalEntry = {
  id: number;
  /** "Spēle", "Spēles sastāvs"; "Sastāvs" on the card of the game (or team, or entry) it belongs to. */
  kind: string;
  name: string | null;
  /** Where the part belongs ("U15 (Futbols), sezona 2026"). */
  context: string | null;
  isPart: boolean;
  /** "izveidota", "mainīts", "noņemts"; agrees with the table's name. */
  action: string;
  lines: ChangeLine[];
};

/** "Spēle AFA Olaine — FK Paraugciems, 09.05.2026", "Spēles sastāvs: Kārlis Izdomātais". */
export function headline(entry: Pick<JournalEntry, "kind" | "name" | "isPart">): string {
  if (entry.name === null) return entry.kind;
  return `${entry.kind}${entry.isPart ? ":" : ""} ${entry.name}`;
}

export function lineText(line: ChangeLine): string {
  if (line.type === "note") return line.text;
  return line.type === "value" ? `${line.label}: ${line.value}` : `${line.label}: ${line.before} → ${line.after}`;
}

const SHOWN_VALUE_LIMIT = 80;
/** Kept before the first difference of two long texts, so the change is read in its sentence. */
const SHOWN_LEAD = 20;
const EMPTY = "—";

const ACTION_WORDS = {
  m: { create: "izveidots", update: "mainīts", delete: "dzēsts", add: "pievienots", remove: "noņemts" },
  f: { create: "izveidota", update: "mainīta", delete: "dzēsta", add: "pievienota", remove: "noņemta" },
  mp: { create: "izveidoti", update: "mainīti", delete: "dzēsti", add: "pievienoti", remove: "noņemti" },
} as const;

function actionWord(words: TableWords | undefined, action: JournalChange["action"]): string {
  const forms = ACTION_WORDS[words?.gender ?? "m"];
  if (!words?.isPart || action === "update") return forms[action];
  return forms[action === "create" ? "add" : "remove"];
}

const ENTITIES: Readonly<Record<string, string>> = { amp: "&", lt: "<", gt: ">", quot: "\"", nbsp: " ", "#39": "'" };

function plainText(html: string): string {
  return html.replace(/<\/(p|li|h\d|tr|td|th)>|<br\s*\/?>/gi, " ").replace(/<[^>]*>/g, "")
    .replace(/&(amp|lt|gt|quot|nbsp|#39);/g, (_, name: string) => ENTITIES[name]).replace(/\s+/g, " ").trim();
}

const isEmpty = (value: unknown) => value === null || value === undefined || value === "";

type Side = "value" | "before" | "after";

type RowContext = {
  records: Records;
  table: string;
  action: JournalChange["action"];
  /** Everything known about the record: its last data, else what the row itself carries. */
  data: Snapshot;
};

/** One stored value in words, never shortened. `side` says which end of the change it is (photos read differently). */
function wordsFor(row: RowContext, column: string, field: Field, value: unknown, other: unknown, side: Side): string {
  if (field.format === "photo") {
    if (isEmpty(value)) return "nav";
    if (side === "after") return isEmpty(other) ? "ir" : "jauns";
    return row.action === "create" ? "ir" : "bija";
  }
  if (isEmpty(value)) return field.empty ?? EMPTY;
  switch (field.format) {
    case "ref": {
      const ref = refOf(row.table, column, value);
      return ref ? recordName(row.records, ref) : String(value);
    }
    case "flag": return value === true || value === 1 ? "jā" : "nē";
    case "date": return formatFullDate(String(value));
    case "birthdate": return formatIsoBirthdate(String(value));
    case "html": return plainText(String(value)) || EMPTY;
    case "place": return typeof value === "number" ? String(value + 1) : String(value);
    case "side": {
      // A side that changed is told by place: after «Samainīt saimniekus un viesus» the game's names would say that
      // a player went over to the other team.
      if (side !== "value") return field.options?.[String(value)] ?? String(value);
      const game = refOf(row.table, "game_id", row.data.game_id);
      return sideName(row.records, game && row.records.get(refId(game)), value) ?? field.options?.[String(value)] ?? String(value);
    }
    default: return field.options?.[String(value)] ?? (typeof value === "object" ? JSON.stringify(value) : String(value));
  }
}

function shorten(text: string, from = 0): string {
  const cut = text.slice(from);
  const lead = from > 0 ? "…" : "";
  return cut.length > SHOWN_VALUE_LIMIT ? `${lead}${cut.slice(0, SHOWN_VALUE_LIMIT - 3)}…` : `${lead}${cut}`;
}

/** Two long texts that begin alike are shown from where they differ, not as two equal beginnings. */
function changeLine(label: string, was: string, is: string, format?: FieldFormat): ChangeLine {
  if (shorten(was) !== shorten(is)) return { type: "change", label, before: shorten(was), after: shorten(is) };
  // The stored values differ but read alike: markup of a text, or namesakes.
  if (was === is) return { type: "note", text: `${label}: ${format === "html" ? "mainīts noformējums" : `cits ieraksts ar tādu pašu nosaukumu „${shorten(is)}”`}` };
  let same = 0;
  while (same < was.length && was[same] === is[same]) same += 1;
  const from = Math.max(0, same - SHOWN_LEAD);
  return { type: "change", label, before: shorten(was, from), after: shorten(is, from) };
}

/** Columns that read as one field when the row carries all of them. */
type Combined = {
  columns: readonly string[];
  label: string;
  /** The one value of a snapshot's columns, in words; null when none is filled. */
  words: (row: RowContext, snapshot: Snapshot) => string | null;
};

const either = (label: string, first: string, second: string): Combined => ({
  columns: [first, second],
  label,
  words: (row, snapshot) => {
    for (const column of [first, second]) {
      if (isEmpty(snapshot[column])) continue;
      return refOf(row.table, column, snapshot[column]) ? referencedName(row.records, row.table, snapshot, column) : String(snapshot[column]);
    }
    return null;
  },
});

const pair = (label: string, home: string, away: string): Combined => ({
  columns: [home, away],
  label,
  words: (_, snapshot) => (isEmpty(snapshot[home]) && isEmpty(snapshot[away]) ? null : `${snapshot[home] ?? EMPTY}:${snapshot[away] ?? EMPTY}`),
});

const COMBINED: Readonly<Record<string, readonly Combined[]>> = {
  games: [
    either("Saimnieki", "home_entry_id", "home_opponent_id"),
    either("Viesi", "away_entry_id", "away_opponent_id"),
    pair("Rezultāts", "home_score", "away_score"),
    pair("Pēcspēles sitieni", "home_penalties", "away_penalties"),
  ],
  game_events: [
    either("Spēlētājs", "player_id", "player_name"),
    either("Otrs dalībnieks", "second_player_id", "second_player_name"),
    { columns: ["minute", "added_minutes", "second"], label: "Laiks", words: (_, snapshot) => eventTime(snapshot) },
  ],
};

/** A game does not store its championship, but the admin reads a new or deleted game by it. */
function championshipLine(row: RowContext, snapshot: Snapshot): ChangeLine | null {
  for (const column of ["home_entry_id", "away_entry_id"]) {
    const ref = refOf("games", column, snapshot[column]);
    const entry = ref && row.records.get(refId(ref));
    const name = entry && referencedName(row.records, "entries", entry, "championship_id");
    if (name) return { type: "value", label: "Čempionāts", value: name };
  }
  return null;
}

/** Marks the writer puts into a row's data beside its columns; they are read apart, not as fields. */
const WRITER_KEYS: ReadonlySet<string> = new Set([MERGE_MARK_KEY, MERGE_INTO_KEY]);

const rawText = (value: unknown) => (isEmpty(value) ? EMPTY : typeof value === "object" ? JSON.stringify(value) : String(value));

/** Columns the schema no longer has (an old row of the journal) have no words: they are shown as stored. */
const goneColumns = (snapshot: Snapshot, known: TableWords["fields"]) =>
  Object.keys(snapshot).filter((column) => !(column in known) && !WRITER_KEYS.has(column));

/** A row of a table the schema no longer has, column by column. */
function rawLines(change: JournalChange): ChangeLine[] {
  const before = change.before ?? {};
  const after = change.after ?? {};
  if (change.action === "update") {
    return goneColumns(after, {}).filter((column) => !sameValue(before[column], after[column]))
      .map((column) => changeLine(column, rawText(before[column]), rawText(after[column])));
  }
  const snapshot = change.action === "create" ? after : before;
  return goneColumns(snapshot, {}).filter((column) => !isEmpty(snapshot[column]))
    .map((column) => ({ type: "value", label: column, value: shorten(rawText(snapshot[column])) }));
}

/** The filled fields of a created or deleted record. */
function wholeLines(row: RowContext, words: TableWords, snapshot: Snapshot): ChangeLine[] {
  const lines: ChangeLine[] = [];
  const done = new Set<string>();
  for (const [column, field] of Object.entries(words.fields)) {
    if (field === "hidden" || done.has(column) || !(column in snapshot)) continue;
    const combined = COMBINED[row.table]?.find((candidate) => candidate.columns.includes(column));
    if (combined) {
      combined.columns.forEach((name) => done.add(name));
      const value = combined.words(row, snapshot);
      if (value !== null) lines.push({ type: "value", label: combined.label, value: shorten(value) });
    } else {
      const value = snapshot[column];
      const isDefault = !field.keepDefault && columnDefault(row.table, column) !== undefined && sameValue(columnDefault(row.table, column), value);
      if (field.inHeading || field.format === "place" || isEmpty(value) || isDefault) continue;
      lines.push({ type: "value", label: field.label, value: shorten(wordsFor(row, column, field, value, null, "value")) });
    }
    if (row.table === "games" && column === "away_entry_id") {
      const championship = championshipLine(row, snapshot);
      if (championship) lines.push(championship);
    }
  }
  return lines;
}

function updateLines(row: RowContext, words: TableWords, before: Snapshot, after: Snapshot): ChangeLine[] {
  // A part's update also carries its owner columns, unchanged: they are not a change.
  const isChanged = (column: string) => column in after && !sameValue(before[column], after[column]);
  const lines: ChangeLine[] = [];
  const done = new Set<string>();
  let hasChange = false;
  for (const [column, field] of Object.entries(words.fields)) {
    if (done.has(column) || !isChanged(column)) continue;
    hasChange = true;
    if (field === "hidden") continue;
    const combined = COMBINED[row.table]?.find((candidate) => candidate.columns.includes(column));
    // Only the whole group can be read as one: a half of a score has no other half in the row.
    if (combined && combined.columns.every((name) => name in after)) {
      combined.columns.forEach((name) => done.add(name));
      lines.push(changeLine(combined.label, combined.words(row, before) ?? EMPTY, combined.words(row, after) ?? EMPTY));
      continue;
    }
    lines.push(changeLine(
      field.label,
      wordsFor(row, column, field, before[column], after[column], "before"),
      wordsFor(row, column, field, after[column], before[column], "after"),
      field.format,
    ));
  }
  for (const column of goneColumns(after, words.fields)) {
    if (!isChanged(column)) continue;
    hasChange = true;
    lines.push(changeLine(column, rawText(before[column]), rawText(after[column])));
  }
  if (hasChange) return lines;

  // The admin chose a value the row already had (recordSet): it counts as set by the admin from now on.
  const confirmed = Object.entries(words.fields).flatMap(([column, field]): ChangeLine[] => (
    field === "hidden" || field.inHeading || !(column in after) ? []
      : [{ type: "value", label: field.label, value: shorten(wordsFor(row, column, field, after[column], null, "value")) }]
  ));
  return confirmed.length === 0 ? [] : [{ type: "note", text: "Apstiprināts, vērtība nemainījās" }, ...confirmed];
}

function linesOf(row: RowContext, change: JournalChange): ChangeLine[] {
  const words = TABLE_WORDS[change.table];
  if (change.table === MIGRATION_TABLE) return [{ type: "note", text: "Dati pārnesti no iepriekšējās datubāzes" }];
  if (!words) return rawLines(change);

  const mergedFrom = mergedFromOf(change.after);
  const notes: ChangeLine[] = [];
  if (mergedFrom !== null) {
    const into = change.after?.[MERGE_INTO_KEY];
    notes.push({
      type: "note",
      text: typeof into === "number" ? `Apvienots ar: ${recordName(row.records, { table: change.table, key: String(into) })}` : "Apvienojot ierakstus",
    });
  }
  if (change.action === "delete") return [...notes, ...wholeLines(row, words, change.before ?? {})];
  if (change.action === "create") return [...notes, ...wholeLines(row, words, change.after ?? {})];
  // The writer's own mark on a game whose events, lineups, staff and referees were saved anew.
  if (change.table === "games" && change.after?.protocol === "replaced") return [{ type: "note", text: "Protokols saglabāts no jauna" }];
  const lines = updateLines(row, words, change.before ?? {}, change.after ?? {});
  if (lines.length === 0 && notes.length === 0) return [{ type: "note", text: "Mainīti tikai tehniskie dati" }];
  return [...notes, ...lines];
}

/** The connections a run by hand was asked for; none named means the whole schedule. */
export function clickedSources(change: JournalChange): number[] {
  const ids = change.table === "sync_runs" ? change.after?.source_ids : undefined;
  return Array.isArray(ids) ? ids.filter((id): id is number => typeof id === "number") : [];
}

/** A person's click on a service table: which one and what was done; a run also says what it was asked to read. */
function clickEntry(change: JournalChange, words: (typeof CLICK_WORDS)[string], records: Records): JournalEntry {
  const data = changeData(change, records);
  const label = words.namedByLabel && typeof data.label === "string" ? data.label : null;
  // A proposal is gone when its game was deleted: then only its number is left.
  const message = change.table === "sync_proposals" && typeof data.message === "string" ? shorten(data.message) : null;
  const sources = clickedSources(change).map((id) => recordName(records, { table: "sources", key: String(id) }));
  return {
    id: change.id,
    kind: words.label,
    name: label ?? `№ ${change.recordKey}`,
    context: message,
    isPart: label !== null,
    action: words.done(change.after),
    lines: change.table === "sync_runs" ? [{ type: "value", label: "Pieslēgumi", value: sources.join(", ") || "visi" }] : [],
  };
}

/** The record's own key and data: its last known data, over what the row carries. */
export function changeData(change: JournalChange, records: Records): Snapshot {
  return {
    ...change.before,
    ...change.after,
    ...pairKeyData(change.table, change.recordKey),
    ...records.get(refId({ table: change.table, key: change.recordKey })),
  };
}

/**
 * The rows in plain words, in the same order. `card` is the record whose «Vēsture» is being read: its own name is left
 * out of the headings.
 */
export function describeJournal(changes: readonly JournalChange[], records: Records, options: { card?: RecordRef } = {}): JournalEntry[] {
  const card = options.card && refId(options.card);
  return changes.map((change) => {
    const click = CLICK_WORDS[change.table];
    if (click) return clickEntry(change, click, records);
    const words = TABLE_WORDS[change.table];
    const data = changeData(change, records);
    const ref = { table: change.table, key: change.recordKey };
    const heading = words ? headingOf(records, ref, data) : { name: null, context: [] };
    const isOfCard = (segment: { ref?: RecordRef } | null) => card !== undefined && segment?.ref !== undefined && refId(segment.ref) === card;
    const name = heading.name && !isOfCard(heading.name) ? heading.name.text : null;
    const context = heading.context.filter((segment) => !isOfCard(segment));
    // Only under its owner: on a player's card, a team's roster and an entry's roster must stay apart.
    const isUnderCard = context.length < heading.context.length;
    return {
      id: change.id,
      kind: isUnderCard && words?.short ? words.short : journalTableLabel(change.table),
      name,
      context: context.map((segment) => segment.text).join(", ") || null,
      isPart: words?.isPart ?? false,
      action: change.table === MIGRATION_TABLE ? ACTION_WORDS.f.update : actionWord(words, change.action),
      lines: linesOf({ records, table: change.table, action: change.action, data }, change),
    };
  });
}
