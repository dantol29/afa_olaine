import { isRecord, MAX_IMPORT_TEXT_LENGTH, parsePreviewAnswers, BROKEN_INPUT } from "@/lib/admin-input/roster-import";
import { MIN_SHIRT_NUMBER } from "@/lib/club-labels";
import type { ParseOptions } from "@/lib/player-import";
import { isAllowedPosition, PLAYER_POSITIONS } from "@/lib/player-positions";
import type { Answers, ManualRow } from "@/lib/preview/roster-plan";

// Input of an entry's Pieteikums: the text of "Ielīmēt tekstu" (with the document's format) or the rows of
// "Pievienot manuāli", both checked through the shared preview, and the edit of one roster row. All of it comes from
// the browser, so every shape is checked here and every meaning again against the database in the save.

/** A roster of one entry fits many times over; more rows is a wrong input. */
export const MAX_MANUAL_ROWS = 60;
const MAX_SHIRT_NUMBER = 999;

export type EntryRosterInput =
  | { kind: "paste"; text: string; options: Required<Pick<ParseOptions, "positionLetters" | "firstNumberIsRow" | "surnameFirst">> }
  | { kind: "manual"; rows: ManualRow[] };

export type EntryRosterSubmission = { input: EntryRosterInput; answers: Answers; versions: Record<string, string> };

function parseShirtNumber(raw: unknown): number | null | "invalid" {
  if (raw === null || raw === undefined || raw === "") return null;
  const value = typeof raw === "number" ? raw : Number(String(raw).trim());
  return Number.isSafeInteger(value) && value >= MIN_SHIRT_NUMBER && value <= MAX_SHIRT_NUMBER ? value : "invalid";
}

function parseManualRow(raw: unknown, index: number): ManualRow | { error: string } {
  if (!isRecord(raw) || typeof raw.name !== "string" || typeof raw.birthdate !== "string") return { error: BROKEN_INPUT };
  const number = parseShirtNumber(raw.number);
  if (number === "invalid") return { error: `${index + 1}. rinda: numuram jābūt veselam skaitlim no ${MIN_SHIRT_NUMBER}.` };
  const position = typeof raw.position === "string" && raw.position ? raw.position : null;
  // The manual form offers the four positions only.
  if (position !== null && !PLAYER_POSITIONS.includes(position)) return { error: `${index + 1}. rinda: nederīga pozīcija.` };
  return { name: raw.name, birthdate: raw.birthdate, number, position };
}

export function parseEntryRosterInput(raw: unknown): { input: EntryRosterInput } | { error: string } {
  if (!isRecord(raw)) return { error: BROKEN_INPUT };
  if (raw.kind === "paste") {
    if (typeof raw.text !== "string" || !isRecord(raw.options)) return { error: BROKEN_INPUT };
    if (!raw.text.trim()) return { error: "Ielīmējiet sarakstu." };
    if (raw.text.length > MAX_IMPORT_TEXT_LENGTH) return { error: "Saraksts ir pārāk garš." };
    const { positionLetters, firstNumberIsRow, surnameFirst } = raw.options;
    if (typeof positionLetters !== "boolean" || typeof firstNumberIsRow !== "boolean" || typeof surnameFirst !== "boolean") return { error: BROKEN_INPUT };
    return { input: { kind: "paste", text: raw.text, options: { positionLetters, firstNumberIsRow, surnameFirst } } };
  }
  if (raw.kind === "manual") {
    if (!Array.isArray(raw.rows)) return { error: BROKEN_INPUT };
    if (raw.rows.length > MAX_MANUAL_ROWS) return { error: "Pārāk daudz rindu." };
    const rows: ManualRow[] = [];
    for (const [index, value] of raw.rows.entries()) {
      const row = parseManualRow(value, index);
      if ("error" in row) return row;
      rows.push(row);
    }
    return { input: { kind: "manual", rows } };
  }
  return { error: BROKEN_INPUT };
}

export function parseEntryRosterSubmission(raw: unknown): { submission: EntryRosterSubmission } | { error: string } {
  const answers = parsePreviewAnswers(raw);
  if ("error" in answers) return answers;
  const input = parseEntryRosterInput((raw as Record<string, unknown>).input);
  if ("error" in input) return input;
  return { submission: { input: input.input, ...answers } };
}

/** The edit of one roster row: number and position; a stored position outside the list may stay as it is. */
export function parseEntryRosterRowInput(formData: FormData, storedPosition: string | null) {
  const number = parseShirtNumber(formData.get("number"));
  const positionText = String(formData.get("position") ?? "").trim();
  const position = positionText || null;
  if (number === "invalid") return { error: `Numuram jābūt veselam skaitlim no ${MIN_SHIRT_NUMBER} līdz ${MAX_SHIRT_NUMBER}.` } as const;
  if (!isAllowedPosition(position, storedPosition)) return { error: "Nederīga pozīcija." } as const;
  return { number, position } as const;
}
