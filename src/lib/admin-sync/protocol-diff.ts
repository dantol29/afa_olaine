// What replacing a game's protocol changes: the rows that differ, and both protocols line by line for the card. The
// input is a proposal's stored JSON (the stored version, or what a source gives with the rows that still wait for a
// person), so older shapes are read as empty. Sequence numbers only order the events: a shifted separator on the
// source's page is no change (as canonicalProtocol in sync/solve/protocol.ts). Pure.
import { EVENT_KIND_LABELS } from "@/lib/protocol-form";

export type ProtocolNames = { players: Readonly<Record<number, string>>; staff: Readonly<Record<number, string>> };
export type ProtocolSection = "events" | "lineups" | "staff" | "referees";
export type ProtocolMark = "same" | "changed" | "added" | "removed";
export type ProtocolLine = {
  /** What the line is about: the same in both columns, unique within one. */
  slot: string; section: ProtocolSection; label: string;
  /** The side of a line-up or staff row, shown before its text. */
  side: string | null;
  text: string; waiting: boolean; mark: ProtocolMark;
};
/** `was` / `becomes` null: there is no such row on that side. */
export type ProtocolChange = { mark: Exclude<ProtocolMark, "same">; label: string; was: string | null; becomes: string | null };
export type ProtocolDiff = {
  changes: ProtocolChange[]; was: ProtocolLine[]; becomes: ProtocolLine[];
  /** Questions asked as soon as the replacement is applied. */
  waitingQuestions: number;
  /** Rows without a person that applying neither writes nor asks about: they are not part of «Jaunais». */
  unaskedRows: string[];
  /** Applying is refused as a whole: the card cannot ask about its waiting rows (sync/proposals/answer.ts). */
  refused?: true;
};

export const SECTION_TITLES: Readonly<Record<ProtocolSection, string>> = {
  events: "Notikumi", lineups: "Sastāvs", staff: "Vadība", referees: "Tiesneši",
};
const SECTIONS = Object.keys(SECTION_TITLES) as ProtocolSection[];
const SIDE_WORDS: Readonly<Record<string, string>> = { home: "mājinieki", away: "viesi" };
const WAITING_TEXT = " — gaida atbildi";
const NOBODY = "—";

type Json = Record<string, unknown>;
const asRecord = (value: unknown): Json => (typeof value === "object" && value !== null && !Array.isArray(value) ? value as Json : {});
const asList = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const asText = (value: unknown): string => (typeof value === "string" ? value : "");
const asNumber = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);

type Row = { row: Json; waiting: boolean };

/** Rows of one section: the stored ones and those still waiting for a person (kept apart from the rows). */
function rowsOf(protocol: unknown, section: ProtocolSection): Row[] {
  const { rows, deferred } = asRecord(protocol);
  const kind = { events: "event", lineups: "lineup", staff: "staff", referees: "referee" }[section];
  return [
    ...asList(asRecord(rows)[section]).map((row) => ({ row: asRecord(row), waiting: false })),
    ...asList(deferred).map(asRecord).filter((item) => item.rowKind === kind).map((item) => ({ row: asRecord(item.row), waiting: true })),
  ];
}

export function protocolPeople(protocol: unknown): { players: number[]; staff: number[] } {
  const ids = (section: ProtocolSection, key: string) =>
    rowsOf(protocol, section).map(({ row }) => asNumber(row[key])).filter((id): id is number => id !== null);
  const events = rowsOf(protocol, "events").flatMap(({ row }) => [asNumber(row.playerId), asNumber(row.secondPlayerId)])
    .filter((id): id is number => id !== null);
  return { players: [...new Set([...events, ...ids("lineups", "playerId")])], staff: [...new Set(ids("staff", "staffId"))] };
}

/** A person of a row: by id, else by the name the source wrote. `ref` tells namesakes apart. */
function person(id: unknown, name: unknown, known: ProtocolNames["players"]): { key: string; text: string; ref: string } | null {
  const number = asNumber(id);
  if (number !== null) return { key: `#${number}`, text: known[number] ?? `№ ${number}`, ref: ` (№ ${number})` };
  const written = asText(name);
  return written ? { key: written, text: written, ref: "" } : null;
}

type Draft = Omit<ProtocolLine, "mark" | "slot" | "text"> & {
  base: string; text: string;
  /** Equal values are the same line; the text alone would hide a namesake put in another's place. */
  value: string;
  refs: string;
};

function eventLine({ row, waiting }: Row, names: ProtocolNames): Draft {
  const first = person(row.playerId, row.playerName ?? row.name, names.players);
  const second = person(row.secondPlayerId, row.secondPlayerName, names.players);
  const kind = asText(row.kind);
  const minute = asNumber(row.minute);
  const added = asNumber(row.addedMinutes);
  const side = SIDE_WORDS[asText(row.side)];
  const time = minute === null ? "" : ` ${minute}${added ? `+${added}` : ""}′`;
  const other = second === null ? "" : kind === "substitution" ? ` ↔ ${second.text}` : ` (piespēle: ${second.text})`;
  return {
    section: "events", side: null, waiting,
    base: [kind, asText(row.side), minute, added, asNumber(row.second)].map((part) => part ?? "").join("|"),
    label: `${EVENT_KIND_LABELS[kind] ?? kind}${time}${side ? ` (${side})` : ""}`,
    text: `${first?.text ?? NOBODY}${other}`,
    value: JSON.stringify([first?.key ?? null, second?.key ?? null, waiting]),
    refs: `${first?.ref ?? ""}${second?.ref ?? ""}`,
  };
}

function lineupLine({ row, waiting }: Row, names: ProtocolNames): Draft {
  const who = person(row.playerId, row.name, names.players);
  const number = asNumber(row.number);
  const facts = [
    number === null ? null : `№ ${number}`, row.isGoalkeeper === true ? "vārtsargs" : null,
    row.isCaptain === true ? "kapteinis" : null, row.isStarter === false ? "rezervē" : null,
  ].filter(Boolean).join(", ");
  const side = SIDE_WORDS[asText(row.side)] ?? null;
  return {
    section: "lineups", side, waiting, base: `${asText(row.side)}|${who?.key ?? ""}`,
    label: side ? `${SECTION_TITLES.lineups}, ${side}` : SECTION_TITLES.lineups,
    text: `${who?.text ?? NOBODY}${facts ? ` · ${facts}` : ""}`,
    value: JSON.stringify([number, row.isStarter ?? null, row.isCaptain === true, row.isGoalkeeper === true, waiting]), refs: "",
  };
}

function staffLine({ row, waiting }: Row, names: ProtocolNames): Draft {
  const who = person(row.staffId, row.name, names.staff);
  const role = asText(row.roleText);
  const side = SIDE_WORDS[asText(row.side)] ?? null;
  return {
    section: "staff", side, waiting, base: `${asText(row.side)}|${who?.key ?? ""}`,
    label: side ? `${SECTION_TITLES.staff}, ${side}` : SECTION_TITLES.staff,
    text: `${who?.text ?? NOBODY}${role ? `, ${role}` : ""}`,
    value: JSON.stringify([role, waiting]), refs: "",
  };
}

function refereeLine({ row, waiting }: Row): Draft {
  const role = asText(row.roleText);
  const name = asText(row.name);
  return {
    section: "referees", side: null, waiting, base: role, label: role ? `Tiesnesis (${role})` : "Tiesnesis",
    text: name || NOBODY, value: JSON.stringify([name, waiting]), refs: "",
  };
}

const LINE_OF: Readonly<Record<ProtocolSection, (row: Row, names: ProtocolNames) => Draft>> = {
  events: eventLine, lineups: lineupLine, staff: staffLine, referees: refereeLine,
};

/** Events in the order of the source (rows without a number last); line-ups and staff by side and name. */
function ordered(protocol: unknown, section: ProtocolSection, names: ProtocolNames): Draft[] {
  const rows = rowsOf(protocol, section);
  const order = ({ row }: Row) => asNumber(row.sequence) ?? Number.MAX_SAFE_INTEGER;
  if (section === "events") rows.sort((a, b) => order(a) - order(b));
  const lines = rows.map((row) => LINE_OF[section](row, names));
  if (section === "lineups" || section === "staff") {
    lines.sort((a, b) => (a.side ?? "").localeCompare(b.side ?? "", "lv") || a.text.localeCompare(b.text, "lv"));
  }
  return lines;
}

/**
 * The lines of one section compared by what they are about. Among several of one kind (two goals without a minute) the
 * equal ones are matched first, so that one dropped does not make the next look changed.
 */
function compareSection(before: Draft[], after: Draft[]) {
  const marks = new Map<Draft, ProtocolMark>();
  const changes: ProtocolChange[] = [];
  for (const base of new Set([...before, ...after].map((line) => line.base))) {
    const olds = before.filter((line) => line.base === base);
    const news = after.filter((line) => line.base === base);
    for (const old of [...olds]) {
      const at = news.findIndex((line) => line.value === old.value);
      if (at < 0) continue;
      marks.set(old, "same").set(news[at], "same");
      news.splice(at, 1);
      olds.splice(olds.indexOf(old), 1);
    }
    for (let index = 0; index < Math.max(olds.length, news.length); index++) {
      const old = olds[index];
      const next = news[index];
      if (old && next) {
        marks.set(old, "changed").set(next, "changed");
        const same = old.text === next.text && old.waiting === next.waiting;
        const shown = (line: Draft) => `${line.text}${same ? line.refs : ""}${line.waiting ? WAITING_TEXT : ""}`;
        changes.push({ mark: "changed", label: next.label, was: shown(old), becomes: shown(next) });
      } else if (old) {
        marks.set(old, "removed");
        changes.push({ mark: "removed", label: old.label, was: `${old.text}${old.waiting ? WAITING_TEXT : ""}`, becomes: null });
      } else {
        marks.set(next, "added");
        changes.push({ mark: "added", label: next.label, was: null, becomes: `${next.text}${next.waiting ? WAITING_TEXT : ""}` });
      }
    }
  }
  const finish = (lines: Draft[]): ProtocolLine[] => {
    const count = new Map<string, number>();
    return lines.map((line) => {
      const { base, value: _value, refs: _refs, ...shown } = line;
      void _value;
      void _refs;
      const index = count.get(base) ?? 0;
      count.set(base, index + 1);
      return {
        // An event's kind already opens its key; the other sections could share one.
        ...shown, slot: `${line.section === "events" ? "" : `${line.section}|`}${base}|#${index}`,
        text: line.waiting ? `${line.text}${WAITING_TEXT}` : line.text, mark: marks.get(line)!,
      };
    });
  };
  return { was: finish(before), becomes: finish(after), changes };
}

/** `before` null: nothing is stored yet. */
export function diffProtocols(
  before: unknown, after: unknown, names: ProtocolNames,
  /** «Protocol changed» is not applied without questions for its waiting rows; a disagreement's value is. */
  { needsQuestions = false, turnedDown = 0 }: { needsQuestions?: boolean; turnedDown?: number } = {},
): ProtocolDiff {
  const { rows, questions, deferred } = asRecord(after);
  const asked = Array.isArray(questions);
  // Without questions a row waiting for its person is neither written nor asked about, so it is not offered.
  const offered = asked ? after : { rows };
  const parts = SECTIONS.map((section) => compareSection(ordered(before, section, names), ordered(offered, section, names)));
  const unasked = asked ? [] : SECTIONS.flatMap((section) => ordered({ deferred }, section, names).map((line) => line.text));
  return {
    changes: parts.flatMap((part) => part.changes), was: parts.flatMap((part) => part.was), becomes: parts.flatMap((part) => part.becomes),
    waitingQuestions: asked ? Math.max(0, questions.length - turnedDown) : 0, unaskedRows: unasked,
    ...(needsQuestions && unasked.length > 0 ? { refused: true as const } : {}),
  };
}

export const CHANGE_SIGNS: Readonly<Record<ProtocolChange["mark"], string>> = { changed: "≠", added: "+", removed: "−" };

export function protocolChangeText({ label, was, becomes }: ProtocolChange): string {
  if (was === null) return `${label}: būs ${becomes}`;
  if (becomes === null) return `${label}: bija ${was}, nebūs`;
  return `${label}: bija ${was}, būs ${becomes}`;
}

export const NO_CHANGES_TEXT = "Rindu saturs nemainās";

/** What applying does with the rows that have no person yet. */
export function protocolWaitingText({ waitingQuestions, unaskedRows, refused }: ProtocolDiff): string | null {
  if (refused) {
    return `Šo kartīti vairs nevar piemērot, jo tajā nav jautājumu par neatpazītajām rindām: ${unaskedRows.join("; ")}. «Piemērot» neko nemainīs: kartīte tiks atzīmēta kā novecojusi, un nākamā ielāde protokolu nolasīs vēlreiz.`;
  }
  if (waitingQuestions > 0) return `Pēc piemērošanas būs jāatbild uz jautājumiem: ${waitingQuestions}.`;
  if (unaskedRows.length > 0) return `Netiks ierakstītas rindas, kurās cilvēks nav atpazīts: ${unaskedRows.join("; ")}. Nākamā ielāde protokolu nolasīs vēlreiz un par tām pajautās.`;
  return null;
}
