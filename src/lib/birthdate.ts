// Shared by the admin form (client) and the server actions, so it must stay free of server-only imports.

const BIRTHDATE_ERROR = "Nederīgs datums. Formāts: DD.MM.GGGG.";

const MIN_BIRTH_YEAR = 1930;
// Youngest person we accept: the academy has no players under this age.
const MIN_AGE_YEARS = 5;
const SEPARATORS = /[-/\\, ]/g;
const BIRTHDATE_PATTERN = /^(\d{1,2})\.(\d{1,2})\.(\d{4})\.?$/;

type BirthdateResult = { ok: true; value: string } | { ok: false; error: string };

/** Swaps one character for one character, so the text length (and the caret position) never changes. */
export function replaceDateSeparators(raw: string): string {
  return raw.replace(SEPARATORS, ".");
}

/** Validates a birthdate and returns it in the stored form "DD.MM.GGGG." */
export function parseBirthdate(raw: string, now: Date = new Date()): BirthdateResult {
  const normalized = replaceDateSeparators(raw.trim()).replace(/\.{2,}/g, ".");
  const match = BIRTHDATE_PATTERN.exec(normalized);
  if (!match) return { ok: false, error: BIRTHDATE_ERROR };

  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]);

  const date = new Date(Date.UTC(year, month - 1, day));
  const isRealDate = date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
  if (!isRealDate) return { ok: false, error: BIRTHDATE_ERROR };

  if (year < MIN_BIRTH_YEAR || year > now.getUTCFullYear() - MIN_AGE_YEARS || date.getTime() > now.getTime()) {
    return { ok: false, error: BIRTHDATE_ERROR };
  }

  return { ok: true, value: `${String(day).padStart(2, "0")}.${String(month).padStart(2, "0")}.${year}.` };
}

const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Validates a typed birthdate (DD.MM.GGGG.) and returns it as schema 1.0.0 stores it: "YYYY-MM-DD". */
export function parseBirthdateIso(raw: string, now: Date = new Date()): BirthdateResult {
  const parsed = parseBirthdate(raw, now);
  if (!parsed.ok) return parsed;
  const [day, month, year] = parsed.value.split(".");
  return { ok: true, value: `${year}-${month}-${day}` };
}

/** A stored "YYYY-MM-DD" as the admin types and reads it, "DD.MM.GGGG."; any other text is shown as it is. */
export function formatIsoBirthdate(value: string): string {
  const match = ISO_DATE_PATTERN.exec(value);
  return match ? `${match[3]}.${match[2]}.${match[1]}.` : value;
}
