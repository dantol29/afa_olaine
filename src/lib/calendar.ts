import { eventPath } from "@/lib/event-path";
import { getClubSchedule, type ClubEvent, type ClubGame, type ClubSchedule, type ClubTeam } from "@/lib/games-server";
import { compareByStart } from "@/lib/ordering";
import { rigaWallClockToUtc } from "@/lib/riga-time";
import { gameSpan } from "@/lib/rules/time";

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export type CalendarEvent = {
  uid: string;
  title: string;
  location: string | null;
  /** The venue's address, kept apart from `location`: clash checks and the admin calendar name the place only. */
  venueAddress?: string | null;
  /** The venue record; null only for an entry a form is still planning. */
  venueId: number | null;
  /** A game's championship, for the venue clash rule. */
  championshipId?: number | null;
  allDay: boolean;
  start: Date;
  end: Date;
  /** Riga-local calendar date, e.g. "2026-09-07" — timezone-safe grouping key. */
  dateKey: string;
  weekdayLabel: string;
  dateLabel: string;
  timeLabel: string | null;
  dayLabel: string;
  monthLabel: string;
  /** A postponed game: shown with its mark at the date it still has; it takes no venue time. */
  isPostponed?: boolean;
  /** What kind of event this is, for at-a-glance color/icon coding. */
  eventType: "game" | "other";
  /** The club's own teams as one label ("WU12, WU8"), shown on the entry. Null for an entry of no team. */
  team: string | null;
  /** Each of those teams on its own, for the admin calendar's team filter: an entry of several teams shows under each
   *  of them. Empty for an entry of no team. */
  teams: string[];
  /** The ids of those teams: two teams of one name (football and futsal U15) are told apart by them. */
  teamIds: number[];
  /** Only set for eventType "game" — the two sides' names and resolved
   *  logo images (or null if no logo is on file for that side). */
  homeTeam?: string;
  awayTeam?: string;
  homeLogo?: string | null;
  awayLogo?: string | null;
  /** Only for an event (eventType "other"): its own public page. */
  href?: string;
};

function capitalize(value: string) {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function formatLabels(start: Date, allDay: boolean) {
  const weekdayLabel = capitalize(
    new Intl.DateTimeFormat("lv-LV", {
      timeZone: "Europe/Riga",
      weekday: "long",
    }).format(start),
  );
  const dateLabel = new Intl.DateTimeFormat("lv-LV", {
    timeZone: "Europe/Riga",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(start);
  const timeLabel = allDay
    ? null
    : new Intl.DateTimeFormat("lv-LV", {
        timeZone: "Europe/Riga",
        hour: "2-digit",
        minute: "2-digit",
      }).format(start);
  const dayLabel = new Intl.DateTimeFormat("lv-LV", {
    timeZone: "Europe/Riga",
    day: "2-digit",
  }).format(start);
  const monthLabel = capitalize(
    new Intl.DateTimeFormat("lv-LV", {
      timeZone: "Europe/Riga",
      month: "short",
    }).format(start),
  ).replace(".", "");
  const dateKey = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Riga",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(start);

  return {
    weekdayLabel,
    dateLabel,
    timeLabel,
    dayLabel,
    monthLabel,
    dateKey,
  };
}

export function toDateKey(date: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Riga",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

function timeToParts(time: string): [number, number] {
  const [hour, minute] = time.split(":").map(Number);
  return [hour, minute];
}

function dateKeyToParts(dateKey: string): [number, number, number] {
  const [year, month, day] = dateKey.split("-").map(Number);
  return [year, month, day];
}


/** The day before a Riga date key, for a game that started the evening before and is still on after midnight. */
function previousDateKey(dateKey: string): string {
  return new Date(Date.parse(`${dateKey}T12:00:00Z`) - MS_PER_DAY).toISOString().slice(0, 10);
}

function teamFields(teams: readonly ClubTeam[]) {
  return {
    // Several teams read "A, B"; none belongs to no team.
    team: teams.map((team) => team.name).join(", ") || null,
    teams: teams.map((team) => team.name),
    teamIds: teams.map((team) => team.id),
  };
}

function eventEntry(event: ClubEvent): CalendarEvent {
  const [year, month, day] = dateKeyToParts(event.date);
  const [endYear, endMonth, endDay] = dateKeyToParts(event.endDate ?? event.date);
  const start = rigaWallClockToUtc(year, month, day, ...timeToParts(event.startTime));
  const end = rigaWallClockToUtc(endYear, endMonth, endDay, ...timeToParts(event.endTime));
  return {
    uid: `event-${event.id}`,
    title: event.title,
    location: event.venue.name,
    venueAddress: event.venue.address,
    venueId: event.venue.id,
    allDay: false,
    start,
    end,
    eventType: "other",
    ...teamFields(event.teams),
    href: eventPath(event.id, event.title),
    ...formatLabels(start, false),
  };
}

function gameEntry(game: ClubGame): CalendarEvent {
  // The end by the rule (plan §6, required change 1): a known end, else the regulation, else 90 minutes; a game past
  // midnight ends on the next day.
  const { start, end } = gameSpan(game, game.championship);
  return {
    uid: `game-${game.id}`,
    title: `${game.home.name} – ${game.away.name}`,
    location: game.venue.name,
    venueAddress: game.venue.address,
    venueId: game.venue.id,
    championshipId: game.championship?.id ?? null,
    allDay: false,
    start,
    end,
    eventType: "game",
    isPostponed: game.status === "postponed",
    ...teamFields(game.teams),
    homeTeam: game.home.name,
    awayTeam: game.away.name,
    homeLogo: game.home.logo,
    awayLogo: game.away.logo,
    ...formatLabels(start, false),
  };
}

/** Shown games and events touching the Riga days of `after` to `before`, inclusive. A multi-day event counts on every
 *  day it covers; a game that started the evening before and runs past midnight counts on the next day too. */
export function scheduleInRange(schedule: Pick<ClubSchedule, "games" | "events">, after: Date, before: Date): CalendarEvent[] {
  const afterKey = toDateKey(after);
  const beforeKey = toDateKey(before);
  const dayBefore = previousDateKey(afterKey);
  const events = schedule.events
    .filter((event) => event.date <= beforeKey && (event.endDate ?? event.date) >= afterKey)
    .map(eventEntry);
  const games = schedule.games
    .filter((game) => game.date >= dayBefore && game.date <= beforeKey)
    .map(gameEntry)
    .filter((game) => game.dateKey >= afterKey || toDateKey(game.end) >= afterKey);
  // Stable sort: items with the same start stay in event, game order.
  return [...events, ...games].sort(compareByStart);
}

/**
 * Wide enough window for client-side week-by-week navigation without
 * regenerating on every "prev/next week" click.
 */
function weekBrowsingWindow() {
  const now = new Date();
  const after = new Date(now);
  after.setMonth(after.getMonth() - 2);
  const before = new Date(now);
  before.setMonth(before.getMonth() + 6);
  return { after, before };
}

/** Events and shown games for the week-browsing calendar widget. */
export async function getScheduleForWeekBrowsing(): Promise<CalendarEvent[]> {
  const { after, before } = weekBrowsingWindow();
  return getScheduleForRange(after, before);
}

export async function getScheduleForRange(after: Date, before: Date): Promise<CalendarEvent[]> {
  return scheduleInRange(await getClubSchedule(), after, before);
}
