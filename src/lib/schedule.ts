// Pure rules for the public lists that show games and events together (/kalendars shows both; the homepage block and /speles the games alone),
// shared by server pages and client components. Events are what is not a game: tournament days, trips, club
// gatherings. An event without teams is for everyone: it shows under every team. A game belongs to every team of both
// our entries; a game of an entry without teams belongs to no team.
import { parseIdParam } from "@/lib/url-state";

type ScheduleTeam = { id: number; name: string; sort: number };

/** The chosen day of /kalendars, `?datums=YYYY-MM-DD`. */
export const CALENDAR_DATE_PARAM = "datums";

/** The shown month, `?menesis=YYYY-MM`: of /speles (without it, the upcoming games) and of /kalendars (a chosen day
 *  names its month itself). */
export const MONTH_PARAM = "menesis";

/** A "YYYY-MM" value that is a real month, or null. */
export function parseMonthParam(value: string | null | undefined): string | null {
  return value && parseDateKeyParam(`${value}-01`) ? value : null;
}

/** A month with something in it, and the teams that have it. */
export type MonthTeams = { month: string; teamIds: number[] };

/** The most months one item marks: its own and a year more. An event may not last longer, but a record stored before
 *  that rule must not make the calendar list thousands of months. */
const MAX_ITEM_MONTHS = 13;

/** The months of the dated items, the earliest first; an item of several days marks every month it touches. */
export function monthIndex(items: readonly { date: string; endDate?: string | null; teams: readonly { id: number }[] }[]): MonthTeams[] {
  const months = new Map<string, Set<number>>();
  for (const item of items) {
    const last = (item.endDate ?? item.date).slice(0, 7);
    for (let month = item.date.slice(0, 7), count = 0; month <= last && count < MAX_ITEM_MONTHS; month = nextMonth(month), count += 1) {
      const teamIds = months.get(month) ?? new Set<number>();
      for (const team of item.teams) teamIds.add(team.id);
      months.set(month, teamIds);
    }
  }
  return [...months].sort(([a], [b]) => a.localeCompare(b)).map(([month, teamIds]) => ({ month, teamIds: [...teamIds] }));
}

function nextMonth(month: string): string {
  const [year, number] = month.split("-").map(Number);
  return number === 12 ? `${year + 1}-01` : `${year}-${String(number + 1).padStart(2, "0")}`;
}

/** The months offered with a team chosen (null: everything). */
export function monthsOfTeam(index: readonly MonthTeams[], teamId: number | null): string[] {
  return index.filter((item) => teamId === null || item.teamIds.includes(teamId)).map((item) => item.month);
}

/** What /speles shows: the asked month; without one the upcoming games (null), or, when there are none, the latest
 *  month with games. Server and browser decide it by this one rule, so they never disagree about what to load. */
export function gamesMonth(value: string | null | undefined, hasUpcoming: boolean, months: readonly string[]): string | null {
  return parseMonthParam(value) ?? (hasUpcoming ? null : months.at(-1) ?? null);
}

/** The year /speles has to ask the server for to show `month`, or null when it has it already: `loaded` is the year
 *  of past games on the page, and a month after today's holds no played game. */
export function yearToLoad(month: string | null, loaded: number | null, todayKey: string): number | null {
  if (!month || month > todayKey.slice(0, 7)) return null;
  const year = Number(month.slice(0, 4));
  return year === loaded ? null : year;
}

/** The month /kalendars shows, "YYYY-MM": the chosen day's, else the asked one, else today's. */
export function calendarMonthKey(day: string | null | undefined, month: string | null | undefined, todayKey: string): string {
  const chosen = parseDateKeyParam(day);
  return chosen ? chosen.slice(0, 7) : parseMonthParam(month) ?? todayKey.slice(0, 7);
}

/** The days /kalendars loads for a year: the year and a week on each side, which its January and December grids show. */
export function calendarYearRange(year: number): { from: string; to: string } {
  return { from: `${year - 1}-12-25`, to: `${year + 1}-01-07` };
}

/** A YYYY-MM-DD value that is a real calendar date, or null. */
export function parseDateKeyParam(value: string | null | undefined): string | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T12:00:00Z`);
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value ? null : value;
}

/** A team as the filters know it: teams of the same name in two sports are told apart by id and listed under their
 *  sport; an inactive team is not listed but its id is still accepted (plan §5.1). */
export type ScheduleFilterTeam = ScheduleTeam & { sport: string; isActive: boolean };

export type ScheduleEvent = {
  id: number;
  title: string;
  day: string;
  month: string;
  year: string;
  /** "YYYY-MM-DD" */
  rawDate: string;
  /** Last day of a multi-day event; null for one day. */
  rawEndDate: string | null;
  startTime: string;
  endTime: string;
  location: string;
  /** The venue's address; null when there is none. */
  address: string | null;
  /** In the club's team order; empty when the event belongs to no team. */
  teams: ScheduleTeam[];
  /** The event's own page; null in the admin preview of an unsaved event. */
  href: string | null;
  isPast: boolean;
};

/** The game fields these rules read; the rest of the game is carried through for its card. */
export type ScheduleGameFields = {
  id: number;
  rawDate: string;
  time: string;
  /** Teams of both our entries, in the club's team order; empty for an entry without teams. */
  teams: ScheduleTeam[];
  isMainTeam: boolean;
  isPast: boolean;
  /** Put off: shown with its mark, among the upcoming ones, until it gets a new date. */
  isPostponed: boolean;
  /** Postponed and the date it still carries has passed. */
  isOverdue: boolean;
};

export type ScheduleEntry<Game extends ScheduleGameFields> =
  | { kind: "game"; key: string; game: Game }
  | { kind: "event"; key: string; event: ScheduleEvent };

function entryDate(entry: ScheduleEntry<ScheduleGameFields>): string {
  return entry.kind === "game" ? entry.game.rawDate : entry.event.rawDate;
}

function entryTime(entry: ScheduleEntry<ScheduleGameFields>): string {
  return entry.kind === "game" ? entry.game.time : entry.event.startTime;
}

function entryIsPast(entry: ScheduleEntry<ScheduleGameFields>): boolean {
  return entry.kind === "game" ? entry.game.isPast : entry.event.isPast;
}

/** Games and events in one chronological list: by date and start time; at the same start a game comes first. */
export function buildSchedule<Game extends ScheduleGameFields>(games: readonly Game[], events: readonly ScheduleEvent[]): ScheduleEntry<Game>[] {
  const entries: ScheduleEntry<Game>[] = [
    ...games.map((game) => ({ kind: "game" as const, key: `game-${game.id}`, game })),
    ...events.map((event) => ({ kind: "event" as const, key: `event-${event.id}`, event })),
  ];
  // Dates are YYYY-MM-DD and times HH:MM, so text order is chronological. The sort is stable, so equal entries
  // keep the input order (games first, each list already ordered by id).
  return entries.sort((a, b) =>
    entryDate(a).localeCompare(entryDate(b)) ||
    entryTime(a).localeCompare(entryTime(b)) ||
    Number(a.kind === "event") - Number(b.kind === "event"),
  );
}

function isOverdue(entry: ScheduleEntry<ScheduleGameFields>): boolean {
  return entry.kind === "game" && entry.game.isOverdue;
}

/** Upcoming entries nearest first, past entries latest first. A postponed game whose old date has passed waits for a
 *  new one at the end of the upcoming list, so it never stands before what is really next. */
export function splitSchedule<Game extends ScheduleGameFields>(entries: readonly ScheduleEntry<Game>[]) {
  const upcoming = entries.filter((entry) => !entryIsPast(entry));
  return {
    upcoming: [...upcoming.filter((entry) => !isOverdue(entry)), ...upcoming.filter(isOverdue)],
    past: entries.filter(entryIsPast).reverse(),
  };
}

/** A team's games and events, by the team's id. A game of an entry without teams is shown only with no team chosen;
 *  an event without teams concerns the whole club and is shown under every team. Null keeps everything. */
export function filterScheduleByTeam<Game extends ScheduleGameFields>(entries: readonly ScheduleEntry<Game>[], teamId: number | null): ScheduleEntry<Game>[] {
  if (teamId === null) return [...entries];
  return entries.filter((entry) => {
    if (entry.kind === "event" && entry.event.teams.length === 0) return true;
    return (entry.kind === "game" ? entry.game.teams : entry.event.teams).some((team) => team.id === teamId);
  });
}

/** The filter's list: active teams that have a game or an event, in the order of `teams` (by sport, then the admin
 *  team order). */
export function scheduleTeamOptions(items: readonly { teams: readonly { id: number }[] }[], teams: readonly ScheduleFilterTeam[]): ScheduleFilterTeam[] {
  const used = new Set(items.flatMap((item) => item.teams.map((team) => team.id)));
  return teams.filter((team) => team.isActive && used.has(team.id));
}

/** The chosen team from `?komanda=<id>`: any team of the club, an inactive one included, so its links and filter keep
 *  working (plan §5.1); null for a missing or unknown id. */
export function parseScheduleTeamParam(value: string | null | undefined, teams: readonly ScheduleFilterTeam[]): number | null {
  return parseIdParam(value, teams);
}

/** The homepage's games row: the coming games (pickHomeEntries), filled up with the latest results when fewer are
 *  coming than the row holds. */
export function pickHomeGames<Game extends ScheduleGameFields>(all: readonly ScheduleEntry<Game>[], count: number): ScheduleEntry<Game>[] {
  const { upcoming, past } = splitSchedule(all);
  const next = pickHomeEntries(upcoming, count);
  return [...next, ...past.slice(0, count - next.length)];
}

/** The homepage block: the main team's next game always comes first, then the nearest other entries. A
 *  postponed game stays in its place while its date is ahead, but is not "the next game" and, once the date has
 *  passed, takes no slot. */
export function pickHomeEntries<Game extends ScheduleGameFields>(all: readonly ScheduleEntry<Game>[], count: number): ScheduleEntry<Game>[] {
  const upcoming = all.filter((entry) => !isOverdue(entry));
  const mainGame = upcoming.find((entry) => entry.kind === "game" && entry.game.isMainTeam && !entry.game.isPostponed);
  if (!mainGame) return upcoming.slice(0, count);
  return [mainGame, ...upcoming.filter((entry) => entry !== mainGame).slice(0, count - 1)];
}
