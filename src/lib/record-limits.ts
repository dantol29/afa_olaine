// Limits of what the admin saves, and the small checks on them. Import-free, so forms (in the browser), the saves and
// scripts that check stored records share one rule.

export const MAX_ARTICLE_TITLE_LENGTH = 100;
export const MAX_ARTICLE_EXCERPT_LENGTH = 250;
export const MAX_EVENT_TITLE_LENGTH = 100;
export const MAX_EVENT_PLACE_LENGTH = 200;
/** A game's and a championship's regulation. */
export const MAX_PERIODS = 6;
export const MAX_PERIOD_MINUTES = 120;

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const CLOCK_TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** A real calendar date in the stored shape; "2026-02-30" and "09.05.2026" are not. */
export function isIsoDate(value: string): boolean {
  const match = ISO_DATE.exec(value);
  if (!match) return false;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return date.toISOString().slice(0, 10) === value;
}

/** A time in the stored shape, "HH:MM". */
export function isClockTime(value: string): boolean {
  return CLOCK_TIME.test(value);
}

/** The same date a year on, the latest an event starting on `date` may end; 29 February gives 28 February. */
export function lastAllowedEndDate(date: string): string {
  const monthDay = date.slice(4) === "-02-29" ? "-02-28" : date.slice(4);
  return `${String(Number(date.slice(0, 4)) + 1).padStart(4, "0")}${monthDay}`;
}

/** The length a text has once saved: without outer spaces, and a new line counted once though a form sends two. */
export function textLength(value: string): number {
  return value.replace(/\r\n/g, "\n").trim().length;
}

/** What a field's counter says. */
export function charsLeftText(value: string, max: number): string {
  const left = max - textLength(value);
  const count = Math.abs(left);
  // Latvian: 1, 21, 31… take the singular, 11 does not.
  const isOne = count % 10 === 1 && count % 100 !== 11;
  if (left < 0) return `Par ${count} ${isOne ? "zīmi" : "zīmēm"} par garu`;
  return isOne ? `Atlikusi ${count} zīme` : `Atlikušas ${count} zīmes`;
}
