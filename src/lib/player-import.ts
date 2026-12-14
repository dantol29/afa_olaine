// Reads a roster pasted from WhatsApp (or typed) into people, then matches them with the players on file. Coaches send
// rosters in many shapes: "Name — 2015", "Name — 04.04.2015", WhatsApp exports with "VĀRTSARGI" headings and
// "Nr 7", and rows copied from a spreadsheet (tab-separated, with English positions). Every line with a name is one
// row: two lines with the same name may be two namesakes, so they are never merged; who each row is, the admin decides
// in the preview. A line with only details ("Nr 7", a date) completes the name line right above it. Nothing here
// touches the database.
import { foldForSearch } from "@/lib/admin-suggestions";
import { parseBirthdate } from "@/lib/birthdate";

// "[08/11/2026, 13:52:38] Sender name: " at the start of a line copied from WhatsApp.
const WHATSAPP_PREFIX = /^\s*\[[^\]]*\]\s*[^:]{1,80}:\s*/;
const LIST_NUMBERING = /^\s*\d{1,3}[.)]\s+/;
const EMOJI = /[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu;
const FULL_DATE = /(?<!\d)(\d{1,2})[./-](\d{1,2})[./-](\d{4})(?!\d)\.?/;
const ISO_DATE = /(?<!\d)(\d{4})-(\d{2})-(\d{2})(?!\d)/;
const SHIRT_NUMBER = /(?:\bnr\.?|#)\s*(\d{1,3})(?!\d)/i;
const BIRTH_YEAR = /(?<!\d)((?:19|20)\d{2})(?!\d)/;
// Academy team names such as "U12", "WU8" or "U10-2".
const TEAM_HEADING = /^w?u\d{1,2}(?:-\d)?$/i;

// Position words in any form ("vārtsargs", "VĀRTSARGI", "uzbrucēji"), matched without diacritics.
const POSITION_STEMS: [stem: string, position: string][] = [
  ["vartsarg", "Vārtsargs"],
  ["aizsarg", "Aizsargs"],
  ["pussarg", "Pussargs"],
  ["uzbruc", "Uzbrucējs"],
];

// English positions as federation spreadsheets write them ("Left offensive defender", "Central striker"). A cell of
// only these words is a position; its main noun picks the group, so an "offensive defender" is still a defender.
const ENGLISH_POSITION_NOUNS: [noun: string, position: string][] = [
  ["goalkeeper", "Vārtsargs"],
  ["keeper", "Vārtsargs"],
  ["defender", "Aizsargs"],
  ["back", "Aizsargs"],
  ["midfielder", "Pussargs"],
  ["midfield", "Pussargs"],
  ["striker", "Uzbrucējs"],
  ["forward", "Uzbrucējs"],
  ["attacker", "Uzbrucējs"],
  ["winger", "Uzbrucējs"],
  ["wing", "Uzbrucējs"],
];
const ENGLISH_POSITION_WORDS = new Set([
  ...ENGLISH_POSITION_NOUNS.map(([noun]) => noun),
  ...["left", "right", "center", "centre", "central", "offensive", "attacking", "defensive", "full"],
]);
// A spreadsheet cell holding only the shirt number.
const NUMBER_CELL = /^\d{1,3}$/;

// One capital letter standing alone is a position in entry documents ("V", "A", "P", "U"). Only with
// `positionLetters`: an initial such as "A. Ozols" loses its dot in cleanName and would otherwise read as a defender,
// so a letter followed by a dot never counts.
const POSITION_LETTERS: Record<string, string> = { V: "Vārtsargs", A: "Aizsargs", P: "Pussargs", U: "Uzbrucējs" };
const POSITION_LETTER = /(?<=^|\s)([VAPU])(?=$|[\s,;])/;
// The row number some entry documents start every line with ("7", "7.", "7)"), cell or plain text.
const ROW_NUMBER = /^\s*\d{1,3}[.)]?(?:\t|\s+)/;

export type ParseOptions = {
  /** Read a single capital V, A, P or U as the position (entry documents). */
  positionLetters?: boolean;
  /** The first number of a line is the row's number in the document, not a shirt number (the Jelgava format). */
  firstNumberIsRow?: boolean;
  /** The text writes the surname first, so every name is turned around (see swapNameOrder). */
  surnameFirst?: boolean;
};

export type ImportLine = {
  lineNumber: number;
  text: string;
  name: string;
  /** Stored form "DD.MM.GGGG.", only for a valid full date. */
  birthdate: string | null;
  /** A year alone ("2015"), which the database cannot store as a birthdate. */
  birthYear: string | null;
  /** A date-like text that is not a real birthdate, so the admin sees why it was dropped. */
  invalidDate: string | null;
  number: number | null;
  position: string | null;
};

export type ParsedRoster = {
  lines: ImportLine[];
  /** A team heading such as "U12" found in the text. */
  teamHint: string | null;
};

function positionOf(word: string): string | null {
  const folded = foldForSearch(word);
  return POSITION_STEMS.find(([stem]) => folded.startsWith(stem))?.[1] ?? null;
}

function englishPositionOf(cell: string): string | null {
  const words = foldForSearch(cell).split(/[\s-]+/).filter(Boolean);
  if (!words.every((word) => ENGLISH_POSITION_WORDS.has(word))) return null;
  return ENGLISH_POSITION_NOUNS.find(([noun]) => words.includes(noun))?.[1] ?? null;
}

/** Takes the shirt number and English position cells out of a tab-separated row copied from a spreadsheet. */
function takeTableCells(text: string): { rest: string; number: number | null; position: string | null } {
  if (!text.includes("\t")) return { rest: text, number: null, position: null };
  let number: number | null = null;
  let position: string | null = null;
  const kept = text.split("\t").filter((rawCell) => {
    const cell = rawCell.trim();
    if (number === null && NUMBER_CELL.test(cell)) {
      number = Number(cell);
      return false;
    }
    const found = englishPositionOf(cell);
    if (found) position = found;
    return !found;
  });
  return { rest: kept.join(" "), number, position };
}

/** Name words without punctuation, for comparing names regardless of word order, case and diacritics. */
export function nameWords(name: string): string[] {
  return foldForSearch(name).split(" ").filter(Boolean);
}

/** One key per name whatever the word order: "Černovs Kristians" and "kristians cernovs" share it. */
export function nameKey(name: string): string {
  return [...nameWords(name)].sort().join(" ");
}

/** "Ozola Anna" → "Anna Ozola": the first word moves to the end; a one-word name stays. */
export function swapNameOrder(name: string): string {
  const [first, ...rest] = name.trim().split(/\s+/);
  return rest.length ? [...rest, first].join(" ") : name.trim();
}

function cleanName(text: string): string {
  return text
    .replace(/[^\p{L}\s'’-]/gu, " ")
    .replace(/\s-+\s|^\s*-+|-+\s*$/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function takeDate(text: string): { rest: string; birthdate: string | null; invalidDate: string | null } {
  const iso = ISO_DATE.exec(text);
  const dotted = iso ? null : FULL_DATE.exec(text);
  const match = iso ?? dotted;
  if (!match) return { rest: text, birthdate: null, invalidDate: null };
  const value = iso ? `${iso[3]}.${iso[2]}.${iso[1]}` : `${match[1]}.${match[2]}.${match[3]}`;
  const parsed = parseBirthdate(value);
  return {
    rest: text.replace(match[0], " "),
    birthdate: parsed.ok ? parsed.value : null,
    invalidDate: parsed.ok ? null : match[0],
  };
}

type LineDetails = {
  date: { birthdate: string | null; invalidDate: string | null };
  shirtNumber: number | null;
  year: string | null;
  position: string | null;
  text: string;
};

/** Fills the empty fields of a name line from the details line under it; a field it already has stays. */
function completeLine(line: ImportLine, details: LineDetails) {
  const hasDate = line.birthdate !== null || line.invalidDate !== null || line.birthYear !== null;
  if (!hasDate) {
    line.birthdate = details.date.birthdate;
    line.invalidDate = details.date.invalidDate;
    line.birthYear = details.year;
  }
  line.number ??= details.shirtNumber;
  line.position ??= details.position;
  line.text = `${line.text} / ${details.text}`;
}

/** Reads every line of the pasted text. Headings set the position of the lines under them. Both options are off
 *  unless the caller knows the text is an entry document. */
export function parseRoster(text: string, options: ParseOptions = {}): ParsedRoster {
  const lines: ImportLine[] = [];
  let sectionPosition: string | null = null;
  let teamHint: string | null = null;

  // Whether the last line with anything on it belonged to the last row (its name line or a details line under it):
  // a details line completes a row only directly under it, not after a heading or a line that was not understood.
  let previousIsRow = false;

  text.split(/\r?\n/).forEach((rawLine, index) => {
    let rest = rawLine.replace(WHATSAPP_PREFIX, "");
    // The row number is dropped before the spreadsheet cells are read, so it never becomes the shirt number.
    if (options.firstNumberIsRow) rest = rest.replace(ROW_NUMBER, "");
    rest = rest.replace(LIST_NUMBERING, "").replace(EMOJI, " ").trim();
    if (!rest) return;
    const followsRow = previousIsRow;
    previousIsRow = false;

    if (TEAM_HEADING.test(rest)) {
      teamHint ??= rest.toUpperCase();
      return;
    }

    const table = takeTableCells(rest);
    rest = table.rest;
    const date = takeDate(rest);
    rest = date.rest;
    const numberMatch = SHIRT_NUMBER.exec(rest);
    if (numberMatch) rest = rest.replace(numberMatch[0], " ");
    const yearMatch = date.birthdate || date.invalidDate ? null : BIRTH_YEAR.exec(rest);
    if (yearMatch) rest = rest.replace(yearMatch[0], " ");

    let position: string | null = table.position;
    if (options.positionLetters) {
      const letter = POSITION_LETTER.exec(rest);
      if (letter) {
        position = POSITION_LETTERS[letter[1]];
        rest = `${rest.slice(0, letter.index)} ${rest.slice(letter.index + letter[0].length)}`;
      }
    }
    const words = cleanName(rest).split(" ").filter(Boolean);
    const nameParts = words.filter((word) => {
      const found = positionOf(word);
      if (found) position = found;
      return !found;
    });
    const name = nameParts.join(" ");
    const shirtNumber = numberMatch ? Number(numberMatch[1]) : table.number;
    const hasDetails = date.birthdate || date.invalidDate || shirtNumber !== null || yearMatch;

    // A line that is only a position word is a heading: "VĀRTSARGI".
    if (!name && position && !hasDetails) {
      sectionPosition = position;
      return;
    }
    const previous = lines.at(-1);
    if (!name) {
      if (hasDetails && followsRow && previous) {
        completeLine(previous, { date, shirtNumber, year: yearMatch?.[1] ?? null, position, text: rawLine.trim() });
        previousIsRow = true;
      }
      return;
    }

    previousIsRow = true;
    lines.push({
      lineNumber: index + 1,
      text: rawLine.trim(),
      name: options.surnameFirst ? swapNameOrder(name) : name,
      birthdate: date.birthdate,
      birthYear: yearMatch?.[1] ?? null,
      invalidDate: date.invalidDate,
      number: shirtNumber,
      position: position ?? sectionPosition,
    });
  });

  return { lines, teamHint };
}
