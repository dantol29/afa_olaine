// Time rules of games and events: the end of a game, "started", "played", "shown", "an event is over". Dates are
// "YYYY-MM-DD" and times "HH:MM" on Riga's wall clock, as stored. "Now" is always passed in, and every comparison with
// it goes through a real instant built for Europe/Riga, so the answer is the same whatever time zone the server runs in.
import type { championships, games } from "@/db/schema";
import { rigaWallClockToUtc } from "@/lib/riga-time";

type Game = typeof games.$inferSelect;
type Championship = typeof championships.$inferSelect;

/** A game whose regulation is unknown is assumed to last this long. */
export const DEFAULT_GAME_MINUTES = 90;
/** Each break between periods. */
export const BREAK_MINUTES = 15;

const MINUTES_PER_DAY = 24 * 60;
const MS_PER_DAY = MINUTES_PER_DAY * 60 * 1000;
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_PATTERN = /^(\d{1,2}):(\d{2})$/;

/** Statuses of a game that takes place at its date and time: it takes the venue and, once started, counts as played.
 *  A postponed game does neither, but stays on the site with its mark (isGameShown). */
const SCHEDULED_STATUSES: ReadonlySet<Game["status"]> = new Set(["normal", "technical"]);

export type WallClock = { date: string; time: string };
export type Regulation = { periods: number; periodMinutes: number };

type RegulationSource = Pick<Game | Championship, "periods" | "periodMinutes">;
export type TimedGame = Pick<Game, "date" | "startTime" | "endTime" | "periods" | "periodMinutes">;

/** The real instant (ms since epoch) of a Riga wall-clock date and time; NaN for a malformed one. */
export function rigaInstant(date: string, time: string): number {
  const dateMatch = DATE_PATTERN.exec(date);
  const timeMatch = TIME_PATTERN.exec(time);
  if (!dateMatch || !timeMatch) return Number.NaN;
  return rigaWallClockToUtc(
    Number(dateMatch[1]), Number(dateMatch[2]), Number(dateMatch[3]), Number(timeMatch[1]), Number(timeMatch[2]),
  ).getTime();
}

function toTime(at: Date | number): number {
  return typeof at === "number" ? at : at.getTime();
}

/** Minutes since midnight of "HH:MM", or null for a malformed time. */
function minutesOfDay(time: string): number | null {
  const match = TIME_PATTERN.exec(time);
  if (!match || Number(match[1]) > 23 || Number(match[2]) > 59) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

/** A wall-clock date and time moved by whole minutes; crosses midnight into the next day (no time zone involved).
 *  A malformed start is returned unchanged, so one bad row gives an empty span (left out of calendars and clash
 *  checks) instead of an exception. */
export function addWallClockMinutes(start: WallClock, minutes: number): WallClock {
  const startMinutes = minutesOfDay(start.time);
  const day = DATE_PATTERN.test(start.date) ? Date.parse(`${start.date}T00:00:00Z`) : Number.NaN;
  if (startMinutes === null || !Number.isFinite(day)) return start;
  const total = startMinutes + minutes;
  const dayShift = Math.floor(total / MINUTES_PER_DAY);
  const inDay = total - dayShift * MINUTES_PER_DAY;
  const date = new Date(day + dayShift * MS_PER_DAY).toISOString().slice(0, 10);
  const time = `${String(Math.floor(inDay / 60)).padStart(2, "0")}:${String(inDay % 60).padStart(2, "0")}`;
  return { date, time };
}

function pairOf(source: RegulationSource | null | undefined): Regulation | null {
  if (!source || source.periods === null || source.periodMinutes === null) return null;
  return { periods: source.periods, periodMinutes: source.periodMinutes };
}

/** Periods and minutes per period: the game's own when both are filled, otherwise the championship's when both are
 *  filled there, otherwise unknown. A single number is never used, at either level. */
export function gameRegulation(game: RegulationSource, championship: RegulationSource | null): Regulation | null {
  return pairOf(game) ?? pairOf(championship);
}

/** Calendar length of a game: periods × minutes plus a break between periods; 90 minutes when the regulation is not
 *  known. Extra time is not counted. Not for players' minutes, which never fall back to a guess (see participation). */
export function calculatedGameMinutes(game: RegulationSource, championship: RegulationSource | null): number {
  const regulation = gameRegulation(game, championship);
  if (!regulation) return DEFAULT_GAME_MINUTES;
  return regulation.periods * regulation.periodMinutes + Math.max(regulation.periods - 1, 0) * BREAK_MINUTES;
}

/** End of a game on the wall clock: the really known end, otherwise the start plus the calculated length. A known end
 *  earlier than the start is on the next day (the game ran past midnight). A known end equal to the start cannot be
 *  real (a game of no length or of a full day), so the calculated end is used instead. */
export function gameEnd(game: TimedGame, championship: RegulationSource | null): WallClock {
  const start = { date: game.date, time: game.startTime };
  const startMinutes = minutesOfDay(game.startTime);
  const endMinutes = game.endTime ? minutesOfDay(game.endTime) : null;
  if (startMinutes !== null && endMinutes !== null && endMinutes !== startMinutes) {
    const length = endMinutes > startMinutes ? endMinutes - startMinutes : endMinutes + MINUTES_PER_DAY - startMinutes;
    return addWallClockMinutes(start, length);
  }
  return addWallClockMinutes(start, calculatedGameMinutes(game, championship));
}

/** Start and end of a game as real instants (for the .ics feed and anything else that needs real time). */
export function gameSpan(game: TimedGame, championship: RegulationSource | null): { start: Date; end: Date } {
  const end = gameEnd(game, championship);
  return { start: new Date(rigaInstant(game.date, game.startTime)), end: new Date(rigaInstant(end.date, end.time)) };
}

/** A game is shown on the site, in calendars and lists: every game but a cancelled one. */
export function isGameShown(game: Pick<Game, "status">): boolean {
  return game.status !== "cancelled";
}

/** A game that is expected to be played when it says: not cancelled, not postponed. */
export function isGameScheduled(game: Pick<Game, "status">): boolean {
  return SCHEDULED_STATUSES.has(game.status);
}

/** The game's start (date and time in Riga) has come: from that very minute it is no longer "upcoming". */
export function hasGameStarted(game: Pick<Game, "date" | "startTime">, now: Date | number): boolean {
  return rigaInstant(game.date, game.startTime) <= toTime(now);
}

/** "Played" is not stored: the start has come and the game is normal or technical. Played games are results
 *  (with the score when there is one); the rest of the shown games are upcoming, a postponed one whatever its date. */
export function isGamePlayed(game: Pick<Game, "date" | "startTime" | "status">, now: Date | number): boolean {
  return isGameScheduled(game) && hasGameStarted(game, now);
}

/** An event is past once its end has come (the end time of its last day in Riga), not from the morning of its day. */
export function hasEventEnded(
  event: { date: string; endDate?: string | null; endTime: string },
  now: Date | number,
): boolean {
  return rigaInstant(event.endDate ?? event.date, event.endTime) <= toTime(now);
}
