import { toDateKey } from "@/lib/calendar";
import { hasEventEnded } from "@/lib/rules/time";

// Order of the admin lists of games, trainings and events: what is coming first (nearest on top), then what is over
// (latest on top). Only the recent past is listed by default so the lists stay short as the seasons pile up.

/** How far back past rows are listed until the admin asks for all of them. */
export const RECENT_PAST_DAYS = 30;
/** URL value of `?aizvaditas=` that lists every past row. */
export const SHOW_ALL_PAST_PARAM = "aizvaditas";
export const SHOW_ALL_PAST_VALUE = "visas";

/** Whether the URL asks for every past row (`?aizvaditas=visas`). */
export function isShowAllPast(value: string | undefined): boolean {
  return value === SHOW_ALL_PAST_VALUE;
}

/** `endDate` is the last day of a multi-day event; `endTime` is the end on the last day. */
type DatedRow = { date: string; endDate?: string | null; startTime: string; endTime: string; id: number };

function lastDay(row: DatedRow): string {
  return row.endDate ?? row.date;
}

function shiftDateKey(dateKey: string, days: number): string {
  const date = new Date(`${dateKey}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function compareChronologically(a: DatedRow, b: DatedRow): number {
  return a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime) || a.id - b.id;
}

/** Splits rows into upcoming (not over yet, nearest first) and past (latest first, recent ones unless `showAllPast`).
 *  A row is over at its end time, by the same rule as on the public site. */
export function splitAdminSchedule<Row extends DatedRow>(rows: readonly Row[], now: Date | number, showAllPast: boolean) {
  const sorted = [...rows].sort(compareChronologically);
  const upcoming = sorted.filter((row) => !hasEventEnded(row, now));
  const allPast = sorted.filter((row) => hasEventEnded(row, now)).reverse();
  const oldestShown = shiftDateKey(toDateKey(new Date(now)), -RECENT_PAST_DAYS);
  const past = showAllPast ? allPast : allPast.filter((row) => lastDay(row) >= oldestShown);
  return { upcoming, past, hiddenPastCount: allPast.length - past.length };
}
